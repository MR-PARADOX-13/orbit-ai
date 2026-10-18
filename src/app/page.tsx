"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChatMessages } from "@/components/chat-messages";
import { Composer } from "@/components/composer";
import { getDemoReply, type ChatMessage } from "@/components/demo";
import { Header } from "@/components/header";
import { Welcome } from "@/components/welcome";

interface ApiReply {
  text: string;
  card: ChatMessage["card"] | null;
}

const STATUS_LABELS = ["Analyzing requirements", "Reading the landscape", "Comparing evidence", "Writing the summary"];

export default function Home() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pending, setPending] = useState(false);
  const [statusLabel, setStatusLabel] = useState<string | null>(null);
  const replyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastFailed = useRef<{ message: string; history: ChatMessage[] } | null>(null);
  const nextId = useRef(0);

  const stopTimers = useCallback(() => {
    if (replyTimer.current) clearTimeout(replyTimer.current);
    if (statusTimer.current) clearInterval(statusTimer.current);
    replyTimer.current = null;
    statusTimer.current = null;
  }, []);

  // Sends to the server pipeline; falls back to the local demo reply if the
  // provider is not configured (keeps the UI playable without keys).
  const fetchReply = useCallback(
    async (text: string, history: ChatMessage[]) => {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message: text,
          history: history.slice(-6).map((m) => ({ role: m.role, content: m.text })),
        }),
      });
      const data = (await res.json()) as { reply?: ApiReply; error?: string };
      if (!res.ok || !data.reply) throw new Error(data.error || "The assistant could not answer. Retry in a moment.");
      return data.reply;
    },
    [],
  );

  const deliver = useCallback((reply: ApiReply) => {
    setMessages((m) => [...m, { id: ++nextId.current, role: "assistant", text: reply.text, card: reply.card ?? undefined }]);
  }, []);

  const send = useCallback(
    async (text: string, retried = false) => {
      if (pending) return;
      const history = messages;
      if (!retried) {
        setMessages((m) => [...m, { id: ++nextId.current, role: "user", text }]);
      } else if (lastFailed.current) {
        lastFailed.current = null;
      }
      lastFailed.current = { message: text, history };
      setPending(true);
      setStatusLabel(STATUS_LABELS[0]);

      let step = 0;
      statusTimer.current = setInterval(() => {
        step = Math.min(step + 1, STATUS_LABELS.length - 1);
        setStatusLabel(STATUS_LABELS[step] ?? null);
      }, 2600);

      try {
        const reply = await fetchReply(text, history);
        stopTimers();
        lastFailed.current = null;
        deliver(reply);
      } catch (err) {
        stopTimers();
        const msg = err instanceof Error ? err.message : "Something went wrong.";
        // No-configuration case: keep the demo experience alive locally
        if (/No API credentials configured/i.test(msg)) {
          const demo = getDemoReply(text);
          deliver({ text: `${demo.text}`, card: null });
        } else {
          deliver({ text: `**${msg}**`, card: null });
        }
      } finally {
        setPending(false);
        setStatusLabel(null);
      }
    },
    [pending, messages, fetchReply, deliver, stopTimers],
  );

  const newChat = useCallback(() => {
    stopTimers();
    lastFailed.current = null;
    setMessages([]);
    setPending(false);
    setStatusLabel(null);
  }, [stopTimers]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduced ? "auto" : "smooth" });
  }, [messages, pending, statusLabel]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Header onNewChat={newChat} />

      <main className="flex min-h-0 flex-1 flex-col">
        <div ref={scrollRef} className="min-h-0 w-full flex-1 overflow-y-auto">
          {messages.length === 0 && !pending ? (
            <Welcome onPrompt={(t) => send(t)} busy={pending} />
          ) : (
            <div className="px-4 py-6 sm:px-6 sm:pt-4 sm:pb-2">
              <ChatMessages messages={messages} pending={pending} />
            </div>
          )}
        </div>
      </main>

      <Composer
        onSend={(t) => send(t)}
        busy={pending}
        statusLabel={statusLabel}
      />
    </div>
  );
}
