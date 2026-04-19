import { NextRequest, NextResponse } from "next/server";
import { getGroqClient, classifyGroqError } from "@/lib/groq";
import { DEFAULT_SUGGEST_PROMPT } from "@/lib/prompts";

export const runtime = "nodejs";
export const maxDuration = 30;

type Analysis = {
  meeting_mode?: string;
  current_goal?: string;
  speaker_need?: string;
  urgency?: string;
  unresolved_points?: string[];
  notable_claims?: string[];
  best_suggestion_types?: string[];
};

type RecentBatch = {
  createdAt?: string;
  suggestions?: Array<{
    type?: string;
    title?: string;
    preview?: string;
  }>;
};

export async function POST(req: NextRequest) {
  try {
    const {
      transcript,
      analysis,
      recentSuggestionBatches = [],
      apiKey,
      promptOverride,
      contextChars = 3000,
    } = await req.json();

    const text = typeof transcript === "string" ? transcript : "";
    if (!text.trim()) {
      return NextResponse.json({ suggestions: emptyStateSuggestions() });
    }

    const groq = getGroqClient(apiKey);

    const windowed = text.length > contextChars ? text.slice(-contextChars) : text;

    const compactBatches: RecentBatch[] = Array.isArray(recentSuggestionBatches)
      ? recentSuggestionBatches.slice(0, 2).map((b: RecentBatch) => ({
          createdAt: b?.createdAt,
          suggestions: Array.isArray(b?.suggestions)
            ? b.suggestions.map((s) => ({
                type: s?.type,
                title: s?.title,
                preview: s?.preview,
              }))
            : [],
        }))
      : [];

    const systemPrompt =
      'You return strict JSON with exactly one top-level key: "suggestions". No markdown. No prose outside JSON.';

    const analysisForPrompt: Analysis = analysis || {};

    const userPrompt = `${promptOverride || DEFAULT_SUGGEST_PROMPT}

## Analysis of the current moment
meeting_mode: ${analysisForPrompt.meeting_mode || "general"}
current_goal: ${analysisForPrompt.current_goal || "(none)"}
speaker_need: ${analysisForPrompt.speaker_need || "summary"}
urgency: ${analysisForPrompt.urgency || "low"}
unresolved_points: ${JSON.stringify(analysisForPrompt.unresolved_points || [])}
notable_claims: ${JSON.stringify(analysisForPrompt.notable_claims || [])}
suggested_types: ${JSON.stringify(analysisForPrompt.best_suggestion_types || [])}

## Recent suggestion batches (avoid repeating these)
${JSON.stringify(compactBatches, null, 2)}

## Transcript (most recent portion — weight the end most)
"""
${windowed}
"""

Now return JSON with exactly 3 suggestions.`;

    const requestBody = {
      model: "openai/gpt-oss-120b" as const,
      messages: [
        { role: "system" as const, content: systemPrompt },
        { role: "user" as const, content: userPrompt },
      ],
      temperature: 0.7,
      response_format: { type: "json_object" as const },
      max_completion_tokens: 1200,
    };

    let completion;
    try {
      completion = await groq.chat.completions.create(requestBody);
    } catch (err: unknown) {
      // On rate-limit, wait the server-advised time once then retry.
      const status = (err as { status?: number })?.status;
      const raw = String((err as Error)?.message || err).toLowerCase();
      if (status === 429 || raw.includes("rate_limit")) {
        const retryMatch = raw.match(/try again in ([\d.]+)s/);
        const waitMs = retryMatch
          ? Math.min(15_000, Math.ceil(parseFloat(retryMatch[1]) * 1000) + 500)
          : 3000;
        await new Promise((r) => setTimeout(r, waitMs));
        completion = await groq.chat.completions.create(requestBody);
      } else {
        throw err;
      }
    }

    const raw = completion.choices[0]?.message?.content ?? "";
    const parsed = safeJson(raw);
    const suggestions = normalizeSuggestions(parsed);

    return NextResponse.json({ suggestions });
  } catch (error) {
    const { code, userMessage } = classifyGroqError(error);
    console.error("SUGGEST ERROR:", code, error);
    // Graceful degradation: return a single informational "card" instead of an
    // error so the UI doesn't flash red banners every refresh while a transient
    // Groq issue (rate limit, 5xx) resolves itself.
    return NextResponse.json({
      suggestions: [
        {
          id: `degraded_${Date.now()}`,
          type: "summary",
          title: "Suggestions paused briefly",
          preview: userMessage,
          rationale: "Transient Groq API issue — next refresh will retry.",
          confidence: 0.5,
        },
      ],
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

// The model occasionally falls back to training-data type names (e.g.
// "question_to_ask") or invents near-synonyms ("clarification") despite the
// prompt's explicit enum. We coerce any such output to the 7 canonical types.
// Belt-and-suspenders: the prompt asks for the 7 types, this normalizer enforces them.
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
  // Legacy names from a previous taxonomy
  question_to_ask: "ask",
  concise_answer: "answer",
  clarification: "answer",
  tradeoff: "risk",
  decision_frame: "answer",
  // Common near-synonyms the model produces
  question: "ask",
  ask_question: "ask",
  factual_answer: "answer",
  statement: "answer",
  explanation: "answer",
  clarify: "answer",
  correction: "fact_check",
  verification: "fact_check",
  fact: "fact_check",
  point: "talking_point",
  argument: "talking_point",
  warning: "risk",
  concern: "risk",
  action: "next_step",
  action_item: "next_step",
  followup: "next_step",
  follow_up: "next_step",
  recap: "summary",
  takeaway: "summary",
};

function coerceType(raw: unknown): string {
  if (typeof raw !== "string") return "summary";
  const lowered = raw.toLowerCase().trim();
  if (CANONICAL_TYPES.has(lowered)) return lowered;
  if (TYPE_ALIASES[lowered]) return TYPE_ALIASES[lowered];
  // Unknown type — default to summary rather than show garbage in the UI
  return "summary";
}

function normalizeSuggestions(parsed: Record<string, unknown>) {
  const rawList = Array.isArray(parsed?.suggestions) ? parsed.suggestions : [];
  return rawList.slice(0, 3).map((s: unknown, i: number) => {
    const obj = (s as Record<string, unknown>) || {};
    return {
      id:
        typeof obj.id === "string" && obj.id
          ? obj.id
          : `s_${Date.now()}_${i}`,
      type: coerceType(obj.type),
      title:
        typeof obj.title === "string" && obj.title.trim()
          ? obj.title.trim()
          : "Untitled",
      preview:
        typeof obj.preview === "string" ? obj.preview.trim() : "",
      rationale:
        typeof obj.rationale === "string" ? obj.rationale.trim() : "",
      confidence:
        typeof obj.confidence === "number"
          ? Math.max(0, Math.min(1, obj.confidence))
          : 0.7,
    };
  });
}

function emptyStateSuggestions() {
  // Shown only if transcript is empty — gives the user something useful immediately.
  return [
    {
      id: `empty_${Date.now()}_0`,
      type: "ask",
      title: "Start with the goal",
      preview:
        "Ask the other person: 'What would make this conversation a success for you?'",
      rationale: "No transcript yet — this is a strong universal opener.",
      confidence: 0.6,
    },
    {
      id: `empty_${Date.now()}_1`,
      type: "talking_point",
      title: "Set context in one sentence",
      preview:
        "Open by naming what you know and what you need to figure out today.",
      rationale: "Anchors the conversation before it starts.",
      confidence: 0.55,
    },
    {
      id: `empty_${Date.now()}_2`,
      type: "summary",
      title: "Mic not capturing yet",
      preview:
        "Click Start Recording and TwinMind will generate live suggestions every ~30s.",
      rationale: "Nudges the user to actually start.",
      confidence: 0.5,
    },
  ];
}
