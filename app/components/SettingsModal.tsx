"use client";

import { useEffect, useState } from "react";
import { Settings } from "@/lib/types";
import { DEFAULT_SETTINGS } from "@/lib/prompts";

type Props = {
  open: boolean;
  onClose: () => void;
  settings: Settings;
  onSave: (s: Settings) => void;
};

type TabId = "key" | "prompts" | "context";

export function SettingsModal({ open, onClose, settings, onSave }: Props) {
  if (!open) return null;
  // Key on the open->true transition remounts the body so its useState(settings)
  // initializer re-runs with the latest external settings. Avoids setState-in-effect.
  return (
    <SettingsModalBody
      initialSettings={settings}
      onClose={onClose}
      onSave={onSave}
    />
  );
}

function SettingsModalBody({
  initialSettings,
  onClose,
  onSave,
}: {
  initialSettings: Settings;
  onClose: () => void;
  onSave: (s: Settings) => void;
}) {
  const [draft, setDraft] = useState<Settings>(initialSettings);
  const [tab, setTab] = useState<TabId>("key");
  const [showKey, setShowKey] = useState(false);

  // Esc to close
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(initialSettings);

  const handleSave = () => {
    onSave(draft);
    onClose();
  };

  const resetPrompt = (key: keyof Settings) => {
    setDraft((d) => ({ ...d, [key]: DEFAULT_SETTINGS[key] }));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0b1020] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Settings</h2>
            <p className="text-xs text-white/50">
              Your API key and prompt edits are stored locally in this browser
              only.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-sm text-white/60 hover:bg-white/5 hover:text-white"
          >
            ✕
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 border-b border-white/10 px-6 pt-3">
          {(
            [
              ["key", "API Key"],
              ["prompts", "Prompts"],
              ["context", "Context"],
            ] as [TabId, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`rounded-t-lg px-4 py-2 text-sm transition ${
                tab === id
                  ? "bg-white/[0.06] text-white"
                  : "text-white/50 hover:text-white/80"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {tab === "key" && (
            <div className="space-y-4">
              <Field label="Groq API Key" hint="Never leaves this browser except to call your own /api routes.">
                <div className="flex gap-2">
                  <input
                    type={showKey ? "text" : "password"}
                    value={draft.apiKey}
                    onChange={(e) =>
                      setDraft({ ...draft, apiKey: e.target.value })
                    }
                    placeholder="gsk_..."
                    className="flex-1 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-white/30 focus:border-white/30 focus:outline-none"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    onClick={() => setShowKey((v) => !v)}
                    className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-white/70 hover:bg-white/10"
                  >
                    {showKey ? "Hide" : "Show"}
                  </button>
                </div>
              </Field>

              <div className="rounded-lg border border-white/10 bg-white/[0.02] p-4 text-xs text-white/60">
                Get a key at{" "}
                <a
                  href="https://console.groq.com/keys"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-white underline underline-offset-2 hover:text-white/80"
                >
                  console.groq.com/keys
                </a>
                . This app uses{" "}
                <code className="rounded bg-white/10 px-1 py-0.5">
                  whisper-large-v3
                </code>{" "}
                for transcription and{" "}
                <code className="rounded bg-white/10 px-1 py-0.5">
                  openai/gpt-oss-120b
                </code>{" "}
                for suggestions and chat.
              </div>
            </div>
          )}

          {tab === "prompts" && (
            <div className="space-y-6">
              <PromptField
                label="Analyze prompt"
                hint="First pass over the transcript. Produces structured situation analysis (meeting mode, speaker need, unresolved points) that feeds the Suggest step."
                value={draft.analyzePrompt}
                onChange={(v) => setDraft({ ...draft, analyzePrompt: v })}
                onReset={() => resetPrompt("analyzePrompt")}
                isDefault={draft.analyzePrompt === DEFAULT_SETTINGS.analyzePrompt}
              />
              <PromptField
                label="Suggest prompt"
                hint="Generates the 3 live suggestion cards using the transcript + analysis + recent batches. This is the most important prompt."
                value={draft.suggestPrompt}
                onChange={(v) => setDraft({ ...draft, suggestPrompt: v })}
                onReset={() => resetPrompt("suggestPrompt")}
                isDefault={draft.suggestPrompt === DEFAULT_SETTINGS.suggestPrompt}
              />
              <PromptField
                label="Expand prompt (on-click)"
                hint="Runs when a user clicks a suggestion card. Produces the detailed answer that appears in chat."
                value={draft.expandPrompt}
                onChange={(v) => setDraft({ ...draft, expandPrompt: v })}
                onReset={() => resetPrompt("expandPrompt")}
                isDefault={draft.expandPrompt === DEFAULT_SETTINGS.expandPrompt}
              />
              <PromptField
                label="Chat prompt (typed questions)"
                hint="System prompt for free-form chat questions typed by the user."
                value={draft.chatPrompt}
                onChange={(v) => setDraft({ ...draft, chatPrompt: v })}
                onReset={() => resetPrompt("chatPrompt")}
                isDefault={draft.chatPrompt === DEFAULT_SETTINGS.chatPrompt}
              />
            </div>
          )}

          {tab === "context" && (
            <div className="space-y-5">
              <NumberField
                label="Suggestions context window (chars)"
                hint="How many chars of the most recent transcript go to the Suggest step. Larger = more context, slower, more tokens."
                value={draft.suggestContextChars}
                onChange={(v) =>
                  setDraft({ ...draft, suggestContextChars: v })
                }
                min={500}
                max={16000}
                step={500}
              />
              <NumberField
                label="Expand context window (chars)"
                hint="Transcript chars sent when a user clicks a card for the detailed answer."
                value={draft.expandContextChars}
                onChange={(v) => setDraft({ ...draft, expandContextChars: v })}
                min={500}
                max={16000}
                step={500}
              />
              <NumberField
                label="Chat context window (chars)"
                hint="Transcript chars sent with typed chat questions."
                value={draft.chatContextChars}
                onChange={(v) => setDraft({ ...draft, chatContextChars: v })}
                min={500}
                max={20000}
                step={500}
              />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-white/10 bg-white/[0.02] px-6 py-4">
          <button
            onClick={() => setDraft({ ...DEFAULT_SETTINGS, apiKey: draft.apiKey })}
            className="text-xs text-white/50 underline-offset-2 hover:text-white/80 hover:underline"
          >
            Reset all to defaults (keeps API key)
          </button>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/70 hover:bg-white/10"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={!dirty}
              className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-black transition hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {dirty ? "Save changes" : "Saved"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 text-sm font-medium text-white/90">{label}</div>
      {hint && <div className="mb-2 text-xs text-white/50">{hint}</div>}
      {children}
    </div>
  );
}

function PromptField({
  label,
  hint,
  value,
  onChange,
  onReset,
  isDefault,
}: {
  label: string;
  hint: string;
  value: string;
  onChange: (v: string) => void;
  onReset: () => void;
  isDefault: boolean;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <div className="text-sm font-medium text-white/90">{label}</div>
        <button
          onClick={onReset}
          disabled={isDefault}
          className="text-xs text-white/50 underline-offset-2 hover:text-white/80 hover:underline disabled:cursor-not-allowed disabled:opacity-40"
        >
          Reset to default
        </button>
      </div>
      <div className="mb-2 text-xs text-white/50">{hint}</div>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={8}
        className="w-full resize-y rounded-lg border border-white/10 bg-white/5 px-3 py-2 font-mono text-xs leading-relaxed text-white placeholder:text-white/30 focus:border-white/30 focus:outline-none"
        spellCheck={false}
      />
    </div>
  );
}

function NumberField({
  label,
  hint,
  value,
  onChange,
  min,
  max,
  step,
}: {
  label: string;
  hint: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <div className="text-sm font-medium text-white/90">{label}</div>
        <div className="text-xs text-white/60">{value.toLocaleString()} chars</div>
      </div>
      <div className="mb-2 text-xs text-white/50">{hint}</div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseInt(e.target.value, 10))}
        className="w-full accent-white"
      />
      <div className="mt-1 flex justify-between text-[10px] text-white/30">
        <span>{min.toLocaleString()}</span>
        <span>{max.toLocaleString()}</span>
      </div>
    </div>
  );
}
