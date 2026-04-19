"use client";

import { Suggestion, SuggestionBatch } from "@/lib/types";

type Props = {
  batches: SuggestionBatch[];
  onSuggestionClick: (s: Suggestion, batchCreatedAt: string) => void;
  onRefresh: () => void;
  isRefreshing: boolean;
  expandingId: string | null;
  disabled: boolean;
  disabledReason?: string;
  secondsUntilNextRefresh: number | null;
};

const TYPE_LABELS: Record<string, string> = {
  ask: "Ask",
  answer: "Answer",
  fact_check: "Fact-check",
  talking_point: "Talking point",
  risk: "Risk",
  next_step: "Next step",
  summary: "Summary",
};

const TYPE_ACCENTS: Record<string, string> = {
  ask: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  answer: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  fact_check: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  talking_point: "bg-violet-500/15 text-violet-300 border-violet-500/30",
  risk: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  next_step: "bg-teal-500/15 text-teal-300 border-teal-500/30",
  summary: "bg-white/10 text-white/70 border-white/20",
};

export function SuggestionsColumn({
  batches,
  onSuggestionClick,
  onRefresh,
  isRefreshing,
  expandingId,
  disabled,
  disabledReason,
  secondsUntilNextRefresh,
}: Props) {
  return (
    <section className="flex min-h-0 flex-col rounded-2xl border border-white/10 bg-white/[0.03] p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-white/70">
            Live Suggestions
          </h2>
          {secondsUntilNextRefresh !== null && !isRefreshing && (
            <span className="text-xs text-white/40">
              next in {secondsUntilNextRefresh}s
            </span>
          )}
        </div>

        <button
          onClick={onRefresh}
          disabled={isRefreshing || disabled}
          title={disabled ? disabledReason : "Manually refresh suggestions"}
          className="rounded-full border border-white/20 bg-white/5 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isRefreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      <div
        className="flex-1 space-y-6 overflow-y-auto pr-1"
        style={{ scrollbarGutter: "stable" }}
      >
        {batches.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center text-sm text-white/40">
            <div className="max-w-xs">
              <div className="mb-2 text-base text-white/60">
                No suggestions yet
              </div>
              <div>
                Suggestions will appear here automatically every ~30s while
                you&apos;re recording.
              </div>
            </div>
          </div>
        ) : (
          batches.map((batch, batchIndex) => (
            <div
              key={batch.id}
              className={batchIndex > 0 ? "opacity-70 hover:opacity-100 transition-opacity" : ""}
            >
              <div className="mb-2 flex items-center gap-2">
                <div
                  className={`h-1.5 w-1.5 rounded-full ${batchIndex === 0 ? "bg-emerald-400" : "bg-white/30"}`}
                />
                <div className="text-[10px] font-medium uppercase tracking-wider text-white/40">
                  {batchIndex === 0 ? "Latest" : ""} {batch.displayTime}
                </div>
              </div>

              <div className="space-y-2">
                {batch.suggestions.map((s) => {
                  const isExpanding = expandingId === s.id;
                  const typeLabel = TYPE_LABELS[s.type] || s.type;
                  const typeAccent =
                    TYPE_ACCENTS[s.type] || TYPE_ACCENTS.summary;
                  return (
                    <button
                      key={s.id}
                      onClick={() => onSuggestionClick(s, batch.createdAt)}
                      disabled={isExpanding}
                      className="group block w-full rounded-xl border border-white/10 bg-white/[0.02] p-3.5 text-left transition hover:border-white/25 hover:bg-white/[0.05] disabled:cursor-wait disabled:opacity-60"
                    >
                      <div className="mb-2 flex items-center gap-2">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${typeAccent}`}
                        >
                          {typeLabel}
                        </span>
                        {typeof s.confidence === "number" && (
                          <span className="text-[10px] text-white/30">
                            {Math.round(s.confidence * 100)}%
                          </span>
                        )}
                        {isExpanding && (
                          <span className="ml-auto text-[10px] text-white/50">
                            Opening…
                          </span>
                        )}
                      </div>
                      <div className="mb-1 text-sm font-semibold text-white">
                        {s.title}
                      </div>
                      <div className="text-sm leading-snug text-white/75">
                        {s.preview}
                      </div>
                      {s.rationale && (
                        <div className="mt-2 text-[11px] italic text-white/35">
                          {s.rationale}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
