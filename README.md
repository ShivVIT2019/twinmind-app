# TwinMind — Live Suggestions

A web app that listens to a live conversation, transcribes it in ~30s chunks with Whisper Large v3, and continuously surfaces 3 useful suggestion cards. Clicking a card opens a detailed answer in the chat panel. Users can also type questions directly.

Built against the spec in the TwinMind Full-Stack / Prompt Engineer assignment.

---

## Live demo

- **Deployed:** https://twinmind-app.vercel.app
- **Repo:** https://github.com/ShivVIT2019/twinmind-app

Paste your Groq API key in the Settings modal when prompted. Nothing is stored server-side.

---

## Running locally

```bash
npm install
npm run dev
# http://localhost:3000
```

You'll be prompted to open Settings on first load. Paste a Groq key from <https://console.groq.com/keys>. The key is stored in `localStorage` and sent only to this app's own `/api/*` routes — it is not committed, not logged, and not shared with any third party.

No `.env` file is required to run the app — all calls go through the user-supplied key. A `GROQ_API_KEY` env variable is supported as a fallback for local development only.

---

## What I built after using TwinMind's product

Before writing code I signed up for TwinMind, recorded a 2-minute session, and looked at what the real product produces. Their post-meeting output is strong: a structured summary with thematic H2 section headings ("Writing Goals Down as a Physical Commitment", "Visual Cues as Daily Reinforcement"), an Action Items checklist tagged by speaker ("Speaker A / listener: …"), and direct-quote preservation pulled verbatim from the transcript.

I deliberately focused this build on the **live** suggestions flow — the mid-conversation layer the spec and prototype highlight — and stopped short of post-recording synthesis. A few things from TwinMind's product I left out on purpose:

- **Thematic section headings.** Useful for a 30+ minute post-meeting summary, overkill for a live-suggestions column. My middle column stays chronological by batch, which matches how a user glances at it during a conversation.
- **Speaker diarization and speaker-tagged action items.** Achievable with Whisper v3's `verbose_json` response format, but adds a layer of parsing and UI that doesn't earn its place in the 30s live loop.
- **Direct-quote preservation.** TwinMind's summary pulls exact transcript phrases in quotes. My card previews paraphrase for brevity. For `fact_check` cards specifically, embedding the verbatim claim being fact-checked would increase trust — worth considering in v2.

What I did that's different from their current flow: **live cards during the conversation** (not just post-meeting synthesis), **click-to-expand into a persistent chat thread**, and **typed questions with transcript context**. The spec and prototype pointed to this layer; that's where I spent the time.

---

## Stack

- **Framework:** Next.js 16 App Router (React 19, TypeScript)
- **Styling:** Tailwind CSS v4
- **Audio capture:** `MediaRecorder` API with start/stop rotation every 30s. **Not** `start(timeslice)` — see note below.
- **Transcription:** Groq `whisper-large-v3` (`/openai/v1/audio/transcriptions`)
- **LLM:** Groq `openai/gpt-oss-120b` for analyze / suggest / expand / chat
- **SDK:** `groq-sdk` on server-side route handlers only (browser never talks directly to Groq)
- **Persistence:** none server-side. `localStorage` for the user's settings.

### Why this stack

- Next.js App Router is a natural fit for "UI + a handful of API routes". No need for a separate backend service, and Vercel deploy is one click.
- Server-side route handlers keep the Groq API key off the wire from the browser's perspective — the browser POSTs the key to the same-origin `/api/*` route, which then makes the Groq call. This means the key is never in a CORS request from `https://claude.ai` to `https://api.groq.com`, and it's never in browser fetch logs beyond the same-origin round trip.
- Tailwind v4 for fast iteration without a component library (the assignment says not to spend time on UI exploration).

---

## Architecture

```
         ┌──────────────────┐
  mic ──►│ MediaRecorder    │──► 30s Blob ──► /api/transcribe (Whisper v3)
         └──────────────────┘                           │
                                                        ▼
         ┌──────────────────┐         text chunk  ┌────────────┐
         │ Transcript state │◄────────────────────│ transcript │
         └──────────────────┘                     └────────────┘
                    │
                    │   every ~30s (auto) or on Refresh click
                    ▼
         ┌──────────────────┐    /api/analyze  (gpt-oss-120b, JSON mode)
         │   Analyze step   │──► { speaker_need, unresolved_points, … }
         └──────────────────┘
                    │
                    ▼
         ┌──────────────────┐    /api/suggest  (gpt-oss-120b, JSON mode)
         │   Suggest step   │──► exactly 3 suggestion cards
         └──────────────────┘        (sees last 2 batches to avoid repeats)
                    │
                    ▼
         ┌──────────────────┐
         │  Suggestions UI  │
         └──────────────────┘
                    │  click
                    ▼
         ┌──────────────────┐    /api/expand  (gpt-oss-120b, JSON mode)
         │   Expand step    │──► detailed answer appended to chat
         └──────────────────┘

  Typed chat input ──────────► /api/chat  (gpt-oss-120b, streaming text)
```

### Why two LLM passes (analyze → suggest) instead of one

The analyze pass is ~200 tokens of output and effectively compresses "what's happening in this conversation right now" into a small structured object (meeting mode, speaker need, unresolved points, notable factual claims, recommended suggestion types).

The suggest pass then sees the full transcript plus that structured analysis plus the last 2 batches of previously-shown cards.

**Benefits of splitting it:**

1. The suggest prompt can be laser-focused on "pick 3 good cards" without also doing situation assessment. Easier to tune, easier to read in Settings.
2. The analysis snapshot is attached to each batch and reused at expand-time, so the detailed answer has the same "read" of the situation the cards were picked from.
3. We can cheaply skip the suggest pass entirely if analysis shows the transcript is empty/noise, and serve an empty-state card set instead.

**Cost of splitting it:** one extra ~300ms API call per refresh. Acceptable at 30s cadence.

---

## Prompt strategy

All default prompts live in `lib/prompts.ts` and are also editable from Settings → Prompts. If the user edits a prompt, the client sends it as `promptOverride`; otherwise the server uses the default.

### Analyze prompt

Produces a strict JSON object: meeting mode, current goal, speaker need, urgency, unresolved points, notable claims, and a recommended set of 3 suggestion types. It's instructed to weight the last ~30s of transcript most heavily — that's what's "happening now" — and to flag specific factual/numeric claims that might be worth fact-checking.

Temperature 0.2, `response_format: json_object`.

### Suggest prompt (the most important one)

Receives: transcript tail, the analysis object (flattened, not raw JSON — easier for the model to attend to), and the last 2 batches of cards shown.

Rules emphasized in the prompt:

1. **Exactly 3 cards.** Hard numeric constraint, repeated twice in the prompt for reliability.
2. **Meaningfully different types.** No three "ask" cards.
3. **Tight type taxonomy with server-side coercion.** The prompt uses 7 types — `ask`, `answer`, `fact_check`, `talking_point`, `risk`, `next_step`, `summary` — each with a one-line definition and an example preview, plus an explicit verb-match rule (if the preview starts with "Ask X…" the type must be `ask`). Despite the explicit enum, the model occasionally falls back to training-data type names like `question_to_ask` or `clarification`. The server-side normalizer in `app/api/suggest/route.ts` has an alias map that coerces any off-spec type to the canonical 7. Belt and suspenders: the prompt asks, the normalizer enforces. Narrowing from 10 overlapping types to 7 distinct ones plus this coercion was the single biggest quality-of-labeling lever.
4. **Anti-repetition against recent batches.** The prompt is explicit: if recent batches already covered angle X, pick a different angle.
5. **Preview must be useful standalone.** A user who never clicks a card should still get value just from the preview. This is called out because the natural LLM instinct is to write a preview that just teases the detailed answer.
6. **Grounded in the transcript.** No generic advice.
7. **Confidence calibration guidance.** 0.9+ only when the transcript strongly supports the card.

Temperature 0.7 (a bit more creative — we want variety), `response_format: json_object`.

### Expand prompt

Triggered when the user clicks a card. Sees the clicked suggestion + analysis snapshot + recent transcript. Instructed to:

- Lead with the direct answer (no "Great question!" openers).
- Speak to the user as if they're in the meeting now.
- Type-specific guidance: for `ask`, give the exact wording to say out loud; for `fact_check`, state what's actually true with a confidence note; for `risk`, name the trigger and a mitigation; for `summary`, say what was NOT said (what's still unresolved).
- Under 180 words. Up to 3 bullet points if they genuinely help.
- Don't invent numbers/names/quotes not in the transcript.

Temperature 0.3, `response_format: json_object`, ~600 max tokens.

### Chat prompt

For free-form typed questions. Receives the full transcript tail plus the last 10 chat turns. Instructed to distinguish between "questions about the meeting" (answer from transcript) and "general knowledge questions" (answer from training, but be clear about it). Temperature 0.4, no JSON mode (it returns plain text).

---

## Key product decisions

### Independent 30s chunks, not overlapping

Each 30s audio chunk is transcribed as a self-contained file. The alternative — rolling overlap — gives slightly better boundary quality but doubles the API cost and adds de-duplication logic. Whisper Large v3 is specifically trained on 30s segments, so this is its sweet spot.

To mitigate boundary artifacts (proper nouns, jargon): the tail of the prior transcript is passed as Whisper's `prompt` parameter on each chunk. Whisper uses this to stay consistent on spelling and style across chunks.

### Why we rotate MediaRecorder instead of using `timeslice`

The obvious way to get 30s chunks is `recorder.start(30_000)`, which fires `dataavailable` every 30s. This does not work with Whisper: MediaRecorder's timeslice emits stream *fragments*, and only the first fragment has a valid webm/mp4 container header. Every subsequent chunk is a headerless byte blob, and Whisper (correctly) rejects it with `400 could not process file - is it a valid media file?`.

Instead, we `start()` a recorder, and every 30s we call `stop()` — which flushes a complete, decodable media file via the `stop` event — then immediately `start()` a fresh recorder on the same MediaStream. Gap between chunks is a few milliseconds in practice. This is the standard workaround documented across the WebRTC community.

### 30s refresh cadence tied to chunking

Auto-refresh runs a countdown that fires every 30s while recording. In practice each refresh is triggered right after a fresh chunk has been transcribed, so the suggestions always reflect the most recent transcript.

### Anti-repetition by seeing recent batches

The suggest route gets the last 2 batches of suggestions compressed to just `{type, title, preview}` and is explicitly instructed to pick fresh angles. In testing, this is the single biggest quality lever — without it, the model tends to re-surface the same "consider the tradeoffs" card every refresh.

### Analysis snapshot stored on each batch

When a user clicks a card, we pass the analysis that was used to generate that batch. This keeps the expand answer's "read of the situation" consistent with why the card was picked in the first place — even if the conversation has moved on since.

### API key never leaves the browser except to same-origin routes

The key is kept in `localStorage` and sent in the JSON body of requests to `/api/*`. The browser never talks to `api.groq.com` directly. The server-side route handlers forward it to Groq via the SDK.

### Empty-state suggestions

If the user clicks Refresh before any audio has been transcribed, the suggest route returns 3 hardcoded universal opener cards ("start with the goal", "set context in one sentence", a nudge to hit Start). Prevents an empty column on first load.

---

## Tradeoffs I'd revisit with more time

1. **No streaming for the expand/chat answers.** Groq SDK supports it; I kept the routes simple by returning the full JSON. For a production version, streaming the answer as tokens arrive would reduce time-to-first-content significantly.
2. **No VAD-based chunking.** Cutting on 30s boundaries means a sentence gets split ~one in four chunks. A voice-activity-detection layer that cuts on silences would produce cleaner transcripts. Whisper handles it fine in practice but it's not pixel-perfect.
3. **Single-retry for rate limits, no exponential backoff.** Each API route retries once with the server-advised wait time on a Groq 429. After that, it degrades gracefully (returns a soft error in-UI rather than throwing). For production at scale you'd want a proper queue with jitter.
4. **Groq free tier has 8000 tokens/min.** On continuous recording, the analyze+suggest+expand+chat pipeline can approach this. The app handles 429s gracefully (one retry, then a "suggestions paused briefly" card), and the next 30s cycle usually succeeds once tokens reset. Upgrading to Groq's dev tier removes this.
5. **No deduplication of repeated transcript snippets.** If Whisper hallucinates a repeated phrase at a chunk boundary (rare but possible), we'd show the duplicate. Could add a simple Levenshtein check.
6. **No model picker.** The spec requires `whisper-large-v3` and `openai/gpt-oss-120b` for fair evaluation, so this is intentional. A production version would expose Whisper-v3-turbo for speed tradeoffs.
7. **Browser audio only.** No system/tab audio capture, which would be useful for remote meetings where the other party is on a call. Needs `getDisplayMedia({ audio: true })` + a UI for picking a tab.

---

## What gets exported

Clicking **Export session** downloads a JSON file with:

- `exportedAt` — ISO timestamp
- `sessionStart` — first recording start time
- `transcript` — every chunk with `createdAt`, `displayTime`, `text`
- `suggestionBatches` — every batch with timestamps, every card, and the analysis snapshot used to generate it
- `chat` — every user turn and assistant response with timestamps and which suggestion (if any) triggered it

Intended to be the evaluation artifact — open it, see exactly what the model did.

---

## File layout

```
app/
  api/
    transcribe/route.ts     Whisper Large v3 transcription
    analyze/route.ts        Situation analysis (JSON)
    suggest/route.ts        3-card suggestion generator (JSON)
    expand/route.ts         Detailed answer on card click (JSON)
    chat/route.ts           Free-form chat (plain text)
  components/
    TranscriptColumn.tsx
    SuggestionsColumn.tsx
    ChatColumn.tsx
    SettingsModal.tsx
    useAudioRecorder.ts     MediaRecorder hook, 30s slicing
  layout.tsx
  page.tsx                  Orchestration: wires recorder → transcribe → analyze → suggest
  globals.css
lib/
  groq.ts                   SDK client + error classification
  prompts.ts                All default prompts + default settings
  storage.ts                localStorage helpers
  types.ts                  Shared types
```

---

## Latency notes

On a good connection, measured end to end:

- **Click Refresh → first suggestion rendered:** ~2–4s. Two sequential LLM calls (analyze + suggest) on gpt-oss-120b. Could be cut to ~1.5s by running them in parallel once we accept that suggest wouldn't get the analysis. I opted for the sequential pipeline for quality.
- **Click a suggestion card → first content in chat:** ~1–2s. Single expand call.
- **Send chat message → first token:** ~0.8–1.5s. Single chat call. (Not streaming, so it's "first token" ≈ "full response" here.)
- **30s audio chunk → transcript line:** ~0.5–1.5s after the chunk closes. Whisper v3 on Groq is very fast.

---

## License

MIT for the submission author. Prompts and architecture are yours to evaluate however you like.
