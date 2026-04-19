import { NextRequest, NextResponse } from "next/server";
import { getGroqClient, classifyGroqError } from "@/lib/groq";
import { DEFAULT_EXPAND_PROMPT } from "@/lib/prompts";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  try {
    const {
      suggestion,
      transcript,
      analysis,
      apiKey,
      promptOverride,
      contextChars = 2500,
    } = await req.json();

    if (!suggestion || typeof suggestion !== "object") {
      return NextResponse.json(
        { error: "Missing suggestion in request body." },
        { status: 400 }
      );
    }

    const groq = getGroqClient(apiKey);

    const text = typeof transcript === "string" ? transcript : "";
    const windowed = text.length > contextChars ? text.slice(-contextChars) : text;

    const systemPrompt =
      'You return strict JSON with exactly one key: "answer". No markdown code fences.';

    const userPrompt = `${promptOverride || DEFAULT_EXPAND_PROMPT}

## Clicked suggestion
${JSON.stringify(suggestion, null, 2)}

## Situation analysis
${JSON.stringify(analysis ?? {}, null, 2)}

## Transcript (most recent portion)
"""
${windowed}
"""

Now return JSON: {"answer": "..."}.`;

    const requestBody = {
      model: "openai/gpt-oss-120b" as const,
      messages: [
        { role: "system" as const, content: systemPrompt },
        { role: "user" as const, content: userPrompt },
      ],
      temperature: 0.3,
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
    const answer = extractAnswer(raw);

    return NextResponse.json({ answer });
  } catch (error) {
    const { code, userMessage } = classifyGroqError(error);
    console.error("EXPAND ERROR:", code, error);
    // Degrade gracefully: return a useful message in the "answer" field
    // (status 200) so the chat bubble shows what happened instead of a red
    // error banner.
    return NextResponse.json({
      answer: `⚠️ ${userMessage}`,
      _degraded: true,
      _degradedReason: code,
    });
  }
}

function extractAnswer(raw: string): string {
  const text = raw.trim();
  if (!text) return "No response generated. Try again.";

  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed.answer === "string" && parsed.answer.trim()) {
      return parsed.answer.trim();
    }
  } catch {
    // continue
  }

  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first !== -1 && last > first) {
    try {
      const parsed = JSON.parse(text.slice(first, last + 1));
      if (parsed && typeof parsed.answer === "string" && parsed.answer.trim()) {
        return parsed.answer.trim();
      }
    } catch {
      // continue
    }
  }

  const m = text.match(/"answer"\s*:\s*"([\s\S]*?)"\s*}/);
  if (m?.[1]) {
    return m[1].replace(/\\"/g, '"').replace(/\\n/g, "\n").trim();
  }

  return text.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
}
