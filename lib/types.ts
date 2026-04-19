export type TranscriptChunk = {
  id: string;
  createdAt: string; // ISO string
  displayTime: string; // e.g. "11:33:34 AM" for rendering
  text: string;
};

export type SuggestionType =
  | "ask"
  | "answer"
  | "fact_check"
  | "talking_point"
  | "risk"
  | "next_step"
  | "summary";

export type Suggestion = {
  id: string;
  type: SuggestionType;
  title: string;
  preview: string;
  rationale: string;
  confidence: number;
};

export type SuggestionBatch = {
  id: string;
  createdAt: string;
  displayTime: string;
  suggestions: Suggestion[];
  analysisSnapshot?: Analysis;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: string;
  displayTime: string;
  sourceSuggestionId?: string;
};

export type Analysis = {
  meeting_mode?: string;
  current_goal?: string;
  speaker_need?: string;
  urgency?: string;
  unresolved_points?: string[];
  notable_claims?: string[];
  best_suggestion_types?: string[];
};

export type Settings = {
  apiKey: string;
  analyzePrompt: string;
  suggestPrompt: string;
  expandPrompt: string;
  chatPrompt: string;
  suggestContextChars: number;
  expandContextChars: number;
  chatContextChars: number;
};

export type ExportPayload = {
  exportedAt: string;
  sessionStart: string | null;
  transcript: TranscriptChunk[];
  suggestionBatches: SuggestionBatch[];
  chat: ChatMessage[];
};
