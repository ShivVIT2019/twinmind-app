import { NextRequest, NextResponse } from "next/server";
import { getGroqClient, classifyGroqError } from "@/lib/groq";

// Needed for Groq SDK on Vercel — Node runtime so File/FormData stream correctly
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const audio = formData.get("audio");
    const apiKey = formData.get("apiKey");
    const mimeType = formData.get("mimeType");
    const promptHint = formData.get("promptHint");

    // Duck-type check: Blobs and Files both have .arrayBuffer and .size
    const isBlobLike =
      audio !== null &&
      typeof audio === "object" &&
      typeof (audio as Blob).arrayBuffer === "function" &&
      typeof (audio as Blob).size === "number";

    if (!isBlobLike) {
      return NextResponse.json(
        { error: "No audio file in request." },
        { status: 400 }
      );
    }

    const audioBlob = audio as Blob;

    const groq = getGroqClient(
      typeof apiKey === "string" && apiKey ? apiKey : undefined
    );

    const resolvedMime =
      typeof mimeType === "string" && mimeType
        ? mimeType
        : audioBlob.type || "audio/webm";

    // Groq SDK accepts any File-like; we normalize to a named File so the
    // multipart boundary carries a filename Whisper is happy with.
    const extension = guessExtension(resolvedMime);
    const normalizedFile = new File(
      [audioBlob],
      `chunk.${extension}`,
      { type: resolvedMime }
    );

    const transcribeRequest = {
      file: normalizedFile,
      model: "whisper-large-v3" as const,
      response_format: "json" as const,
      language: "en",
      temperature: 0,
      // promptHint is the tail of previous transcript — gives Whisper context
      // across chunk boundaries for consistent spelling of names/jargon.
      ...(typeof promptHint === "string" && promptHint
        ? { prompt: promptHint.slice(-220) }
        : {}),
    };

    let transcription;
    try {
      transcription = await groq.audio.transcriptions.create(transcribeRequest);
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status;
      const raw = String((err as Error)?.message || err).toLowerCase();
      if (status === 429 || raw.includes("rate_limit")) {
        const retryMatch = raw.match(/try again in ([\d.]+)s/);
        const waitMs = retryMatch
          ? Math.min(15_000, Math.ceil(parseFloat(retryMatch[1]) * 1000) + 500)
          : 3000;
        await new Promise((r) => setTimeout(r, waitMs));
        transcription = await groq.audio.transcriptions.create(transcribeRequest);
      } else {
        throw err;
      }
    }

    const text = (transcription as { text?: string })?.text?.trim() || "";
    return NextResponse.json({ text });
  } catch (error) {
    const { status, userMessage, code } = classifyGroqError(error);
    console.error("TRANSCRIBE ERROR:", code, error);
    return NextResponse.json({ error: userMessage, code }, { status });
  }
}

function guessExtension(mime: string): string {
  if (!mime) return "webm";
  if (mime.includes("webm")) return "webm";
  if (mime.includes("mp4")) return "mp4";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("wav")) return "wav";
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  return "webm";
}
