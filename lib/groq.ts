import Groq from "groq-sdk";

export function getGroqClient(apiKey?: string) {
  const key = apiKey || process.env.GROQ_API_KEY;
  if (!key) {
    const err = new Error(
      "No Groq API key provided. Open Settings and paste your key."
    );
    (err as Error & { code: string }).code = "NO_API_KEY";
    throw err;
  }
  return new Groq({ apiKey: key });
}

/**
 * Classify an error thrown by groq-sdk so the API routes can return
 * consistent user-facing messages.
 */
export function classifyGroqError(err: unknown): {
  status: number;
  userMessage: string;
  code: string;
} {
  const e = err as { status?: number; code?: string; message?: string };
  const status = typeof e?.status === "number" ? e.status : 500;
  const code = e?.code || "UNKNOWN";
  const raw = String(e?.message || err).toLowerCase();

  if (code === "NO_API_KEY") {
    return {
      status: 400,
      code,
      userMessage:
        "No Groq API key configured. Open Settings and paste your key.",
    };
  }

  if (status === 401 || raw.includes("invalid api key") || raw.includes("unauthorized")) {
    return {
      status: 401,
      code: "INVALID_API_KEY",
      userMessage:
        "Groq rejected the API key. Open Settings and check the key.",
    };
  }

  if (status === 429 || raw.includes("rate_limit") || raw.includes("rate limit")) {
    return {
      status: 429,
      code: "RATE_LIMIT",
      userMessage:
        "Hit Groq's rate limit. Wait a few seconds and try again.",
    };
  }

  if (status >= 500) {
    return {
      status,
      code: "GROQ_SERVER_ERROR",
      userMessage: "Groq is having a moment. Try again in a few seconds.",
    };
  }

  return {
    status,
    code,
    userMessage: "Something went wrong calling Groq. Check the console.",
  };
}
