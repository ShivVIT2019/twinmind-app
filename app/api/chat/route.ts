import { NextRequest, NextResponse } from "next/server";
import { getGroqClient, classifyGroqError } from "@/lib/groq";
import { DEFAULT_CHAT_PROMPT } from "@/lib/prompts";

export const runtime = "nodejs";
export const maxDuration = 30;

type HistoryMessage = {
  role: "user" | "assistant";
  text: string;
};

export async function POST(req: NextRequest) {
  try {
    const {
      userMessage,
      transcript,
      chatHistory = [],
      apiKey,
      promptOverride,
      contextChars = 4000,
    } = await req.json();

    if (typeof userMessage !== "string" || !userMessage.trim()) {
      return NextResponse.json(
        { error: "Missing user message." },
        { status: 400 }
      );
    }

    const groq = getGroqClient(apiKey);

    const text = typeof transcript === "string" ? transcript : "";
    const windowed = text.length > contextChars ? text.slice(-contextChars) : text;

    const history: HistoryMessage[] = Array.isArray(chatHistory)
      ? chatHistory
          .filter(
            (m: HistoryMessage) =>
              m &&
              (m.role === "user" || m.role === "assistant") &&
              typeof m.text === "string"
          )
          .slice(-10) // keep last 10 turns for context
      : [];

    const systemContent = `${promptOverride || DEFAULT_CHAT_PROMPT}

## Meeting transcript so far (most recent portion)
"""
${windowed || "(no transcript captured yet)"}
"""`;

    const requestBody = {
      model: "openai/gpt-oss-120b" as const,
      messages: [
        { role: "system" as const, content: systemContent },
        ...history.map((m) => ({
          role: m.role,
          content: m.text,
        })),
        { role: "user" as const, content: userMessage },
      ],
      temperature: 0.4,
      max_completion_tokens: 900,
    };

    let completion;
    try {
      completion = await groq.chat.completions.create(requestBody);
    } catch (err: unknown) {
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

    const raw = completion.choices[0]?.message?.content?.trim() ?? "";
    const answer = raw || "No response generated. Try rephrasing.";

    return NextResponse.json({ answer });
  } catch (error) {
    const { code, userMessage } = classifyGroqError(error);
    console.error("CHAT ERROR:", code, error);
    return NextResponse.json({
      answer: `⚠️ ${userMessage}`,
      _degraded: true,
      _degradedReason: code,
    });
  }
}
