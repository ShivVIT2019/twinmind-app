"use client";

import { useEffect, useRef } from "react";
import { TranscriptChunk } from "@/lib/types";
import { RecorderState } from "./useAudioRecorder";

type Props = {
  transcript: TranscriptChunk[];
  isRecording: boolean;
  recorderState: RecorderState;
  isTranscribing: boolean;
  onStart: () => void;
  onStop: () => void;
  error: string | null;
};

export function TranscriptColumn({
  transcript,
  isRecording,
  recorderState,
  isTranscribing,
  onStart,
  onStop,
  error,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to latest line whenever transcript grows
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [transcript.length]);

  return (
    <section className="flex min-h-0 flex-col rounded-2xl border border-white/10 bg-white/[0.03] p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-white/70">
            Transcript
          </h2>
          {isRecording && (
            <span className="inline-flex items-center gap-1.5 text-xs text-red-300">
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-400" />
              Recording
            </span>
          )}
          {isTranscribing && !isRecording && (
            <span className="text-xs text-white/50">Transcribing…</span>
          )}
        </div>

        <button
          onClick={isRecording ? onStop : onStart}
          disabled={recorderState === "requesting"}
          className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${
            isRecording
              ? "bg-red-500/90 text-white hover:bg-red-500"
              : "bg-white text-black hover:bg-white/90 disabled:opacity-50"
          }`}
        >
          {recorderState === "requesting"
            ? "Starting…"
            : isRecording
              ? "Stop"
              : "Start Recording"}
        </button>
      </div>

      {error && (
        <div className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
          {error}
        </div>
      )}

      <div
        ref={scrollRef}
        className="flex-1 space-y-4 overflow-y-auto pr-1"
        style={{ scrollbarGutter: "stable" }}
      >
        {transcript.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center text-sm text-white/40">
            <div className="max-w-xs">
              <div className="mb-2 text-base text-white/60">
                No transcript yet
              </div>
              <div>
                Click <span className="text-white/80">Start Recording</span>{" "}
                and start talking. Chunks of transcript will appear here every
                ~30 seconds.
              </div>
            </div>
          </div>
        ) : (
          transcript.map((chunk) => (
            <div key={chunk.id} className="text-sm leading-relaxed">
              <div className="mb-1 text-xs text-white/40">
                {chunk.displayTime}
              </div>
              <div className="text-white/90">{chunk.text}</div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
