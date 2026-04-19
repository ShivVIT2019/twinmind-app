"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Length of each transcript-bound audio chunk. ~30s is Whisper Large v3's sweet spot.
const CHUNK_MS = 30_000;

// Try codecs in order of preference. webm/opus is widely supported on Chromium
// and Firefox; Safari needs mp4. If none of these are supported, recording is
// unavailable in this browser.
function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4;codecs=mp4a.40.2",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c)) return c;
    } catch {
      // ignore
    }
  }
  return undefined;
}

export type RecorderState = "idle" | "requesting" | "recording" | "error";

/**
 * Captures mic audio and emits a self-contained media-file Blob every ~30s.
 *
 * Implementation note: we deliberately do NOT use MediaRecorder.start(timeslice).
 * A timeslice callback emits stream *fragments* — only the first one has a
 * valid container header, so Whisper (and any other standalone decoder) rejects
 * every subsequent one with "could not process file". Instead, we use
 * start() + stop()/start() on an interval. Each stop() flushes a complete,
 * decodable webm/mp4 file, and a fresh MediaRecorder is immediately started on
 * the same MediaStream. Gap between chunks is a few ms in practice.
 */
export function useAudioRecorder(options: {
  onChunk: (blob: Blob, mimeType: string) => void;
  onError?: (message: string) => void;
}) {
  const { onChunk, onError } = options;

  const [state, setState] = useState<RecorderState>("idle");
  const [error, setError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const mimeTypeRef = useRef<string>("audio/webm");
  const chunkBufferRef = useRef<Blob[]>([]);
  const rotateTimerRef = useRef<number | null>(null);
  const stoppedByUserRef = useRef<boolean>(false);

  const onChunkRef = useRef(onChunk);
  useEffect(() => {
    onChunkRef.current = onChunk;
  }, [onChunk]);

  const clearRotateTimer = () => {
    if (rotateTimerRef.current !== null) {
      window.clearInterval(rotateTimerRef.current);
      rotateTimerRef.current = null;
    }
  };

  const stopStreamTracks = () => {
    streamRef.current?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // ignore
      }
    });
    streamRef.current = null;
  };

  // Held in a ref so the "stop" handler can call it without creating a
  // circular dependency (needed to recreate the recorder after a rotation).
  const createRecorderRef = useRef<
    ((stream: MediaStream, mimeType: string) => MediaRecorder) | null
  >(null);

  useEffect(() => {
    createRecorderRef.current = (stream: MediaStream, mimeType: string) => {
      const recorder = new MediaRecorder(stream, { mimeType });
      // Fresh buffer for this recorder's lifetime
      chunkBufferRef.current = [];

      recorder.addEventListener("dataavailable", (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          chunkBufferRef.current.push(ev.data);
        }
      });

      recorder.addEventListener("stop", () => {
        // Assemble all buffered parts into a single, complete media file.
        const parts = chunkBufferRef.current;
        chunkBufferRef.current = [];
        if (parts.length > 0) {
          const complete = new Blob(parts, { type: mimeType });
          // Drop absurdly small blobs (<2KB is almost certainly empty silence)
          if (complete.size > 2048) {
            onChunkRef.current(complete, mimeType);
          }
        }

        // If the user hasn't hit Stop, immediately start a fresh recorder on
        // the same stream so we keep capturing with only a tiny gap.
        if (!stoppedByUserRef.current && streamRef.current && createRecorderRef.current) {
          try {
            const next = createRecorderRef.current(streamRef.current, mimeType);
            recorderRef.current = next;
            next.start();
          } catch (err) {
            console.error("Failed to restart recorder", err);
          }
        }
      });

      recorder.addEventListener("error", (ev) => {
        console.error("MediaRecorder error:", ev);
        const msg = "Microphone recording error.";
        setError(msg);
        onError?.(msg);
      });

      return recorder;
    };
  }, [onError]);

  const start = useCallback(async () => {
    if (state === "recording" || state === "requesting") return;

    setState("requesting");
    setError(null);
    stoppedByUserRef.current = false;

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      const msg = "This browser doesn't support microphone capture.";
      setError(msg);
      onError?.(msg);
      setState("error");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      streamRef.current = stream;

      const mimeType = pickMimeType();
      if (!mimeType) {
        const msg = "No supported audio codec in this browser.";
        setError(msg);
        onError?.(msg);
        setState("error");
        stopStreamTracks();
        return;
      }
      mimeTypeRef.current = mimeType;

      const recorder = createRecorderRef.current?.(stream, mimeType);
      if (!recorder) {
        const msg = "Recorder not ready yet.";
        setError(msg);
        onError?.(msg);
        setState("error");
        stopStreamTracks();
        return;
      }
      recorderRef.current = recorder;
      recorder.start();

      // Rotate the recorder every CHUNK_MS. Each rotation calls stop() which
      // fires the "stop" handler above — that handler emits the completed
      // blob and starts a fresh recorder (because stoppedByUserRef is false).
      rotateTimerRef.current = window.setInterval(() => {
        const r = recorderRef.current;
        if (r && r.state === "recording") {
          try {
            r.stop();
          } catch (err) {
            console.error("Rotate stop failed", err);
          }
        }
      }, CHUNK_MS);

      setState("recording");
    } catch (err) {
      const msg =
        (err as Error)?.name === "NotAllowedError"
          ? "Microphone permission denied. Check your browser site settings."
          : "Could not start microphone.";
      setError(msg);
      onError?.(msg);
      setState("error");
      stopStreamTracks();
    }
  }, [state, onError]);

  const stop = useCallback(() => {
    stoppedByUserRef.current = true;
    clearRotateTimer();

    const r = recorderRef.current;
    if (r && r.state !== "inactive") {
      try {
        r.stop(); // will emit the final chunk via the stop handler
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;

    // Give the stop handler a beat to fire, then release the mic.
    setTimeout(() => {
      stopStreamTracks();
    }, 100);

    setState("idle");
  }, []);

  useEffect(() => {
    return () => {
      stoppedByUserRef.current = true;
      clearRotateTimer();
      try {
        recorderRef.current?.stop();
      } catch {
        // ignore
      }
      recorderRef.current = null;
      stopStreamTracks();
    };
  }, []);

  return {
    state,
    isRecording: state === "recording",
    error,
    start,
    stop,
  };
}
