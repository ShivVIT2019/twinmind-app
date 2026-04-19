"use client";

import { useEffect, useRef, useState } from "react";
import { ChatMessage } from "@/lib/types";

type Props = {
  chat: ChatMessage[];
  onSendMessage: (text: string) => void;
  isSending: boolean;
  disabled: boolean;
  disabledReason?: string;
};

export function ChatColumn({
  chat,
  onSendMessage,
  isSending,
  disabled,
  disabledReason,
}: Props) {
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [chat.length]);

  // Auto-grow textarea up to a cap
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [input]);

  const submit = () => {
    const text = input.trim();
    if (!text || isSending || disabled) return;
    onSendMessage(text);
    setInput("");
  };

  return (
    <section className="flex min-h-0 flex-col rounded-2xl border border-white/10 bg-white/[0.03] p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-white/70">
          Chat
        </h2>
        <div className="text-xs text-white/40">{chat.length} messages</div>
      </div>

      <div
        ref={scrollRef}
        className="flex-1 space-y-3 overflow-y-auto pr-1"
        style={{ scrollbarGutter: "stable" }}
      >
        {chat.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center text-sm text-white/40">
            <div className="max-w-xs">
              <div className="mb-2 text-base text-white/60">
                Nothing here yet
              </div>
              <div>
                Click a suggestion to expand it, or type a question below to
                ask about the meeting.
              </div>
            </div>
          </div>
        ) : (
          chat.map((msg) => (
            <ChatBubble key={msg.id} message={msg} />
          ))
        )}
      </div>

      <div className="mt-4 border-t border-white/10 pt-3">
        {disabled && disabledReason && (
          <div className="mb-2 text-xs text-amber-300/80">{disabledReason}</div>
        )}
        <div className="flex items-end gap-2">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={
              disabled
                ? "Add your Groq API key in Settings to enable chat"
                : "Ask anything about the meeting… (Enter to send, Shift+Enter for newline)"
            }
            disabled={disabled || isSending}
            rows={1}
            className="flex-1 resize-none rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-white/30 focus:border-white/30 focus:outline-none disabled:opacity-50"
          />
          <button
            onClick={submit}
            disabled={disabled || isSending || !input.trim()}
            className="shrink-0 rounded-xl bg-white px-4 py-2 text-sm font-medium text-black transition hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isSending ? "…" : "Send"}
          </button>
        </div>
      </div>
    </section>
  );
}

function ChatBubble({ message }: { message: ChatMessage }) {
  const isUser = message.role === "user";
  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
          isUser
            ? "bg-white text-black"
            : "bg-white/[0.06] text-white/90 border border-white/10"
        }`}
      >
        <div
          className={`mb-1 text-[10px] uppercase tracking-wider ${
            isUser ? "text-black/50" : "text-white/40"
          }`}
        >
          {isUser ? "You" : "Assistant"} · {message.displayTime}
        </div>
        <div className="whitespace-pre-wrap">{message.text}</div>
      </div>
    </div>
  );
}
