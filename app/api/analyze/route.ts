import { NextRequest, NextResponse } from "next/server";
import { getGroqClient, classifyGroqError } from "@/lib/groq";
import { DEFAULT_ANALYZE_PROMPT } from "@/lib/prompts";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  try {
    const { transcript, apiKey, promptOverride } = await req.json();

    const text = typeof transcript === "string" ? transcript : "";
    if (!text.trim()) {
      // No transcript yet — return a neutral analysis so suggest can skip or
      // return a gentle "start talking" card.
      return NextResponse.json({
        meeting_mode: "general",
        current_goal: "",
        speaker_need: "summary",
        urgency: "low",
        unresolved_points: [],
        notable_claims: [],
        best_suggestion_types: ["ask", "talking_point", "summary"],
      });
    }

    const groq = getGroqClient(apiKey);

    // Keep last ~4000 chars for analysis — enough for context, small enough to be fast.
    const windowed = text.length > 4000 ? text.slice(-4000) : text;

    const systemPrompt =
      "You return strict JSON only. No prose, no markdown, no code fences.";
    const userPrompt = `${promptOverride || DEFAULT_ANALYZE_PROMPT}

Transcript (most recent portion):
"""
${windowed}
"""`;

    const completion = await groq.chat.completions.create({
      model: "openai/gpt-oss-120b",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.2,
      response_format: { type: "json_object" },
      max_completion_tokens: 1200,
    });

    const raw = completion.choices[0]?.message?.content ?? "{}";
    const parsed = safeJson(raw);

    return NextResponse.json(normalizeAnalysis(parsed));
  } catch (error) {
    const { code } = classifyGroqError(error);
    console.error("ANALYZE ERROR:", code, error);
    // Graceful degradation: return a neutral analysis instead of erroring out,
    // so the suggest step can still run even if analyze had a blip (e.g.
    // token cap hit, transient 5xx, rate limit).
    return NextResponse.json({
      meeting_mode: "general",
      current_goal: "",
      speaker_need: "summary",
      urgency: "low",
      unresolved_points: [],
      notable_claims: [],
      best_suggestion_types: ["ask", "talking_point", "summary"],
      _degraded: true,
      _degradedReason: code,
    });
  }
}

function safeJson(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw);
  } catch {
    const first = raw.indexOf("{");
    const last = raw.lastIndexOf("}");
    if (first !== -1 && last > first) {
      try {
        return JSON.parse(raw.slice(first, last + 1));
      } catch {
        return {};
      }
    }
    return {};
  }
}

const CANONICAL_TYPES = new Set([
  "ask",
  "answer",
  "fact_check",
  "talking_point",
  "risk",
  "next_step",
  "summary",
]);

const TYPE_ALIASES: Record<string, string> = {
  question_to_ask: "ask",
  concise_answer: "answer",
  clarification: "answer",
  tradeoff: "risk",
  decision_frame: "answer",
  question: "ask",
  clarify: "answer",
  correction: "fact_check",
  warning: "risk",
  action: "next_step",
  followup: "next_step",
  follow_up: "next_step",
  recap: "summary",
  takeaway: "summary",
};

function coerceType(raw: string): string | null {
  const lowered = raw.toLowerCase().trim();
  if (CANONICAL_TYPES.has(lowered)) return lowered;
  if (TYPE_ALIASES[lowered]) return TYPE_ALIASES[lowered];
  return null;
}

function normalizeAnalysis(obj: Record<string, unknown>) {
  const asString = (v: unknown, fallback = "") =>
    typeof v === "string" ? v : fallback;
  const asArray = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];

  const rawTypes = asArray(obj.best_suggestion_types).slice(0, 3);
  // Coerce each to canonical; drop unknowns; de-dupe
  const coerced = Array.from(
    new Set(
      rawTypes
        .map((t) => coerceType(t))
        .filter((t): t is string => t !== null)
    )
  );
  const best_suggestion_types =
    coerced.length === 3 ? coerced : ["ask", "talking_point", "summary"];

  return {
    meeting_mode: asString(obj.meeting_mode, "general"),
    current_goal: asString(obj.current_goal, ""),
    speaker_need: asString(obj.speaker_need, "summary"),
    urgency: asString(obj.urgency, "low"),
    unresolved_points: asArray(obj.unresolved_points),
    notable_claims: asArray(obj.notable_claims),
    best_suggestion_types,
  };
}
