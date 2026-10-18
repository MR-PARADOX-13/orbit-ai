import type { ChatMessage } from "@/components/demo";
import { OrbitMark } from "@/components/orbit-mark";
import { ProductCard } from "@/components/product-card";
import { RichText } from "@/components/rich-text";

function AssistantAvatar() {
  return (
    <span
      aria-hidden="true"
      className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[radial-gradient(circle_at_33%_28%,#FFFFFF_0%,#FFFDF9_45%,#EDE5D6_80%,#D3C7B3_100%)] shadow-raised-sm"
    >
      <OrbitMark className="h-7 w-7" />
    </span>
  );
}

function TypingRow() {
  return (
    <li className="flex gap-3">
      <AssistantAvatar />
      <div
        role="status"
        aria-label="ORBIT is preparing a demo reply"
        className="bubble-assist flex items-center gap-1.5 rounded-msg px-4 py-3.5"
      >
        <span className="typing-dot" />
        <span className="typing-dot" style={{ animationDelay: "140ms" }} />
        <span className="typing-dot" style={{ animationDelay: "280ms" }} />
      </div>
    </li>
  );
}

function MessageRow({ message }: { message: ChatMessage }) {
  const user = message.role === "user";
  return (
    <li className={`msg-in flex gap-3 ${user ? "flex-row-reverse" : ""}`}>
      {!user && <AssistantAvatar />}
      <div className={`flex min-w-0 flex-col gap-3 ${user ? "items-end" : "items-start"} max-w-[min(42rem,88%)]`}>
        <div
          className={`${user ? "bubble-user rounded-msg" : "bubble-assist rounded-msg"} px-4 py-3 text-md leading-relaxed sm:px-5 sm:py-3.5 sm:text-base`}
        >
          {user ? (
            <p className="whitespace-pre-wrap">{message.text}</p>
          ) : (
            <RichText text={message.text} />
          )}
        </div>
        {message.card && <ProductCard data={message.card} />}
      </div>
    </li>
  );
}

export function ChatMessages({
  messages,
  pending,
}: {
  messages: ChatMessage[];
  pending: boolean;
}) {
  return (
    <ol
      role="log"
      aria-label="Conversation"
      aria-live="polite"
      className="mx-auto flex w-full max-w-3xl flex-col gap-5"
    >
      {messages.map((m) => (
        <MessageRow key={m.id} message={m} />
      ))}
      {pending && <TypingRow />}
      <li aria-hidden="true" className="h-1" />
    </ol>
  );
}
