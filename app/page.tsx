"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TranscriptColumn } from "./components/TranscriptColumn";
import { SuggestionsColumn } from "./components/SuggestionsColumn";
import { ChatColumn } from "./components/ChatColumn";
import { SettingsModal } from "./components/SettingsModal";
import { useAudioRecorder } from "./components/useAudioRecorder";
import { loadSettings, saveSettings } from "@/lib/storage";
import { DEFAULT_SETTINGS } from "@/lib/prompts";
import {
  Analysis,
  ChatMessage,
  ExportPayload,
  Settings,
  Suggestion,
  SuggestionBatch,
  TranscriptChunk,
} from "@/lib/types";

const REFRESH_INTERVAL_MS = 30_000;

function nowIso() {
  return new Date().toISOString();
}
function nowDisplay() {
  return new Date().toLocaleTimeString();
}
function uid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `id_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export default function Page() {
  // ---- Settings (loaded from localStorage on mount) ----
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    const loaded = loadSettings();
    setSettings(loaded);
    setSettingsLoaded(true);
    // If no API key on first load, nudge the user by opening settings
    if (!loaded.apiKey) setSettingsOpen(true);
  }, []);

  const handleSaveSettings = (s: Settings) => {
    setSettings(s);
    saveSettings(s);
  };

  // ---- Session state ----
  const [sessionStart, setSessionStart] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<TranscriptChunk[]>([]);
  const [batches, setBatches] = useState<SuggestionBatch[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);

  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [expandingId, setExpandingId] = useState<string | null>(null);
  const [isChatSending, setIsChatSending] = useState(false);

  const [banner, setBanner] = useState<{
    kind: "error" | "info";
    text: string;
  } | null>(null);

  // Keep a ref to settings so async callbacks always see the latest
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const transcriptText = useMemo(
    () => transcript.map((t) => t.text).join(" "),
    [transcript]
  );
  const transcriptRef = useRef(transcriptText);
  useEffect(() => {
    transcriptRef.current = transcriptText;
  }, [transcriptText]);

  const batchesRef = useRef(batches);
  useEffect(() => {
    batchesRef.current = batches;
  }, [batches]);

  // ---- Refresh countdown (purely visual) ----
  const [secondsUntilRefresh, setSecondsUntilRefresh] = useState<number | null>(
    null
  );

  // ---- Audio capture -> transcribe ----
  const handleAudioChunk = useCallback(async (blob: Blob, mimeType: string) => {
    const currentSettings = settingsRef.current;
    if (!currentSettings.apiKey) {
      setBanner({
        kind: "error",
        text: "No API key — open Settings and paste your Groq key.",
      });
      return;
    }

    setIsTranscribing(true);
    try {
      const formData = new FormData();
      formData.append("audio", blob, "chunk.webm");
      formData.append("mimeType", mimeType);
      formData.append("apiKey", currentSettings.apiKey);
      // Give Whisper the tail of the prior transcript as a prompt hint for
      // consistent name/jargon spelling across chunk boundaries.
      const hint = transcriptRef.current.slice(-500);
      if (hint) formData.append("promptHint", hint);

      const res = await fetch("/api/transcribe", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) {
        const msg =
          typeof data?.error === "string"
            ? data.error
            : "Transcription failed.";
        setBanner({ kind: "error", text: msg });
        return;
      }

      const text = typeof data?.text === "string" ? data.text.trim() : "";
      if (!text) return; // silent chunk — skip

      setTranscript((prev) => [
        ...prev,
        {
          id: uid(),
          createdAt: nowIso(),
          displayTime: nowDisplay(),
          text,
        },
      ]);
    } catch (err) {
      console.error(err);
      setBanner({
        kind: "error",
        text: "Couldn't reach the transcription API.",
      });
    } finally {
      setIsTranscribing(false);
    }
  }, []);

  const recorder = useAudioRecorder({
    onChunk: handleAudioChunk,
    onError: (msg) => setBanner({ kind: "error", text: msg }),
  });

  // ---- Refresh pipeline: analyze -> suggest ----
  const runRefresh = useCallback(async () => {
    const currentSettings = settingsRef.current;
    if (!currentSettings.apiKey) {
      setBanner({
        kind: "error",
        text: "Add your Groq API key in Settings to generate suggestions.",
      });
      return;
    }

    const currentTranscript = transcriptRef.current;
    if (!currentTranscript.trim()) {
      setBanner({
        kind: "info",
        text: "Start recording first — there's no transcript to suggest from.",
      });
      return;
    }

    setIsRefreshing(true);
    setBanner(null);

    try {
      // Step 1: analyze
      const analyzeRes = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: currentTranscript,
          apiKey: currentSettings.apiKey,
          promptOverride:
            currentSettings.analyzePrompt !== DEFAULT_SETTINGS.analyzePrompt
              ? currentSettings.analyzePrompt
              : undefined,
        }),
      });
      if (!analyzeRes.ok) {
        const err = await safeJson(analyzeRes);
        throw new Error(err?.error || `Analyze failed (${analyzeRes.status})`);
      }
      const analysis = (await analyzeRes.json()) as Analysis;

      // Step 2: suggest (uses analysis + recent batches for anti-repetition)
      const recentBatches = batchesRef.current.slice(0, 2);
      const suggestRes = await fetch("/api/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: currentTranscript,
          analysis,
          recentSuggestionBatches: recentBatches,
          apiKey: currentSettings.apiKey,
          contextChars: currentSettings.suggestContextChars,
          promptOverride:
            currentSettings.suggestPrompt !== DEFAULT_SETTINGS.suggestPrompt
              ? currentSettings.suggestPrompt
              : undefined,
        }),
      });
      if (!suggestRes.ok) {
        const err = await safeJson(suggestRes);
        throw new Error(err?.error || `Suggest failed (${suggestRes.status})`);
      }
      const suggestData = await suggestRes.json();

      const suggestions: Suggestion[] = Array.isArray(suggestData?.suggestions)
        ? suggestData.suggestions.map((s: Partial<Suggestion>) => ({
            id: s.id || uid(),
            type: (s.type as Suggestion["type"]) || "summary",
            title: s.title || "Untitled",
            preview: s.preview || "",
            rationale: s.rationale || "",
            confidence:
              typeof s.confidence === "number" ? s.confidence : 0.7,
          }))
        : [];

      const newBatch: SuggestionBatch = {
        id: uid(),
        createdAt: nowIso(),
        displayTime: nowDisplay(),
        suggestions,
        analysisSnapshot: analysis,
      };

      setBatches((prev) => [newBatch, ...prev]);
    } catch (err) {
      console.error(err);
      setBanner({
        kind: "error",
        text:
          (err as Error)?.message ||
          "Couldn't refresh suggestions. Try again.",
      });
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  // ---- Auto-refresh every ~30s while recording ----
  useEffect(() => {
    if (!recorder.isRecording) {
      setSecondsUntilRefresh(null);
      return;
    }

    // Kick off countdown that fires runRefresh every 30s
    let elapsed = 0;
    setSecondsUntilRefresh(30);
    const tick = setInterval(() => {
      elapsed += 1;
      const remaining = REFRESH_INTERVAL_MS / 1000 - elapsed;
      if (remaining <= 0) {
        elapsed = 0;
        setSecondsUntilRefresh(30);
        // Only refresh if we actually have transcript content
        if (transcriptRef.current.trim()) {
          runRefresh();
        }
      } else {
        setSecondsUntilRefresh(remaining);
      }
    }, 1000);

    return () => clearInterval(tick);
  }, [recorder.isRecording, runRefresh]);

  // ---- Session start tracking ----
  useEffect(() => {
    if (recorder.isRecording && !sessionStart) {
      setSessionStart(nowIso());
    }
  }, [recorder.isRecording, sessionStart]);

  // ---- Suggestion click -> expand -> append to chat ----
  const handleSuggestionClick = useCallback(
    async (suggestion: Suggestion, batchCreatedAt: string) => {
      const currentSettings = settingsRef.current;
      if (!currentSettings.apiKey) {
        setBanner({
          kind: "error",
          text: "Add your Groq API key to expand suggestions.",
        });
        return;
      }
      if (expandingId === suggestion.id) return;

      setExpandingId(suggestion.id);

      // Find analysis snapshot from this batch
      const batch = batchesRef.current.find((b) =>
        b.suggestions.some((s) => s.id === suggestion.id)
      );
      const analysisSnapshot = batch?.analysisSnapshot;

      const userMsg: ChatMessage = {
        id: uid(),
        role: "user",
        text: suggestion.preview || suggestion.title,
        createdAt: nowIso(),
        displayTime: nowDisplay(),
        sourceSuggestionId: suggestion.id,
      };
      const loadingMsg: ChatMessage = {
        id: uid(),
        role: "assistant",
        text: "…",
        createdAt: nowIso(),
        displayTime: nowDisplay(),
      };
      setChat((prev) => [...prev, userMsg, loadingMsg]);

      try {
        const res = await fetch("/api/expand", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            suggestion,
            transcript: transcriptRef.current,
            analysis: analysisSnapshot,
            apiKey: currentSettings.apiKey,
            contextChars: currentSettings.expandContextChars,
            promptOverride:
              currentSettings.expandPrompt !== DEFAULT_SETTINGS.expandPrompt
                ? currentSettings.expandPrompt
                : undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(
            (typeof data?.error === "string" && data.error) ||
              `Expand failed (${res.status})`
          );
        }
        const answer =
          typeof data?.answer === "string" && data.answer.trim()
            ? data.answer.trim()
            : "No answer generated.";

        setChat((prev) =>
          prev.map((m) => (m.id === loadingMsg.id ? { ...m, text: answer } : m))
        );
      } catch (err) {
        const msg = (err as Error)?.message || "Couldn't expand suggestion.";
        setChat((prev) =>
          prev.map((m) =>
            m.id === loadingMsg.id ? { ...m, text: `⚠️ ${msg}` } : m
          )
        );
      } finally {
        setExpandingId(null);
      }

      // Mark unused for lint
      void batchCreatedAt;
    },
    [expandingId]
  );

  // ---- Typed chat message ----
  const handleSendChatMessage = useCallback(
    async (text: string) => {
      const currentSettings = settingsRef.current;
      if (!currentSettings.apiKey) {
        setBanner({
          kind: "error",
          text: "Add your Groq API key to chat.",
        });
        return;
      }

      setIsChatSending(true);

      const userMsg: ChatMessage = {
        id: uid(),
        role: "user",
        text,
        createdAt: nowIso(),
        displayTime: nowDisplay(),
      };
      const loadingMsg: ChatMessage = {
        id: uid(),
        role: "assistant",
        text: "…",
        createdAt: nowIso(),
        displayTime: nowDisplay(),
      };
      setChat((prev) => [...prev, userMsg, loadingMsg]);

      try {
        // Include the existing chat history (excluding the two we just added)
        const historyForApi = chat
          .filter((m) => m.text && m.text !== "…")
          .slice(-10)
          .map((m) => ({ role: m.role, text: m.text }));

        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userMessage: text,
            transcript: transcriptRef.current,
            chatHistory: historyForApi,
            apiKey: currentSettings.apiKey,
            contextChars: currentSettings.chatContextChars,
            promptOverride:
              currentSettings.chatPrompt !== DEFAULT_SETTINGS.chatPrompt
                ? currentSettings.chatPrompt
                : undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(
            (typeof data?.error === "string" && data.error) ||
              `Chat failed (${res.status})`
          );
        }
        const answer =
          typeof data?.answer === "string" && data.answer.trim()
            ? data.answer.trim()
            : "No answer generated.";

        setChat((prev) =>
          prev.map((m) => (m.id === loadingMsg.id ? { ...m, text: answer } : m))
        );
      } catch (err) {
        const msg = (err as Error)?.message || "Couldn't send chat.";
        setChat((prev) =>
          prev.map((m) =>
            m.id === loadingMsg.id ? { ...m, text: `⚠️ ${msg}` } : m
          )
        );
      } finally {
        setIsChatSending(false);
      }
    },
    [chat]
  );

  // ---- Export ----
  const handleExport = () => {
    const payload: ExportPayload = {
      exportedAt: nowIso(),
      sessionStart,
      transcript,
      suggestionBatches: batches,
      chat,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `twinmind-session-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Dismiss banner after 6s
  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(() => setBanner(null), 6000);
    return () => clearTimeout(t);
  }, [banner]);

  const hasApiKey = !!settings.apiKey;
  const disabledReason = !hasApiKey ? "Add your Groq API key in Settings" : undefined;

  if (!settingsLoaded) {
    // Avoid hydration mismatch: don't render columns until we've read localStorage
    return (
      <main className="min-h-screen bg-[#0b1020]">
        <div className="flex h-screen items-center justify-center text-white/50">
          Loading…
        </div>
      </main>
    );
  }

  return (
    <main className="flex h-screen flex-col bg-[#0b1020] text-white">
      {/* Header */}
      <header className="flex items-center justify-between border-b border-white/10 bg-[#0b1020]/80 px-5 py-3 backdrop-blur">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-sky-500 to-fuchsia-500 text-xs font-bold">
            TM
          </div>
          <div>
            <div className="text-sm font-semibold leading-tight">
              TwinMind
            </div>
            <div className="text-[11px] leading-tight text-white/50">
              Live meeting copilot
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleExport}
            disabled={
              transcript.length === 0 &&
              batches.length === 0 &&
              chat.length === 0
            }
            className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white/80 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Export session
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            className={`rounded-lg border px-3 py-1.5 text-xs transition ${
              hasApiKey
                ? "border-white/10 bg-white/5 text-white/80 hover:bg-white/10"
                : "border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
            }`}
          >
            {hasApiKey ? "⚙ Settings" : "⚙ Add API key"}
          </button>
        </div>
      </header>

      {/* Banner */}
      {banner && (
        <div
          className={`border-b px-5 py-2 text-sm ${
            banner.kind === "error"
              ? "border-red-500/30 bg-red-500/10 text-red-200"
              : "border-sky-500/30 bg-sky-500/10 text-sky-200"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Three columns */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-3">
        <TranscriptColumn
          transcript={transcript}
          isRecording={recorder.isRecording}
          recorderState={recorder.state}
          isTranscribing={isTranscribing}
          onStart={recorder.start}
          onStop={recorder.stop}
          error={recorder.error}
        />

        <SuggestionsColumn
          batches={batches}
          onSuggestionClick={handleSuggestionClick}
          onRefresh={runRefresh}
          isRefreshing={isRefreshing}
          expandingId={expandingId}
          disabled={!hasApiKey}
          disabledReason={disabledReason}
          secondsUntilNextRefresh={secondsUntilRefresh}
        />

        <ChatColumn
          chat={chat}
          onSendMessage={handleSendChatMessage}
          isSending={isChatSending}
          disabled={!hasApiKey}
          disabledReason={disabledReason}
        />
      </div>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onSave={handleSaveSettings}
      />
    </main>
  );
}

async function safeJson(res: Response) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}
