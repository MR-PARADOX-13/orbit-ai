"use client";

import type { CSSProperties } from "react";
import type { ChatMessage } from "@/components/demo";
import type { Product } from "@/lib/products/schema";
import { OrbitMark } from "@/components/orbit-mark";
import { ProductStrip } from "@/components/product-strip";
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
      <div className="flex w-full min-w-0 max-w-[min(42rem,88%)] flex-col items-start gap-3">
        <div
          role="status"
          aria-label="ORBIT replies are being prepared"
          className="bubble-assist flex items-center gap-1.5 rounded-msg px-4 py-3.5"
        >
          <span className="typing-dot" />
          <span className="typing-dot" style={{ animationDelay: "140ms" }} />
          <span className="typing-dot" style={{ animationDelay: "280ms" }} />
        </div>
        <SkeletonStrip />
      </div>
    </li>
  );
}

/* Skeleton tiles: promise-shaped placeholders while search is live. Reduced
   motion turns the shimmer off; the grey blocks remain (content, not motion). */
function SkeletonStrip() {
  return (
    <div className="hidden w-full gap-3 sm:grid sm:grid-cols-2" aria-hidden="true">
      {[0, 1].map((i) => (
        <div key={i} className="card-in flex flex-col gap-2 rounded-msg bg-surface p-2.5 shadow-raised-sm" style={{ "--stagger": `${140 + i * 120}ms` } as CSSProperties}>
          <div className="skeleton aspect-[4/3] w-full rounded-chip" />
          <div className="skeleton h-3.5 w-3/4 rounded-pill" />
          <div className="skeleton h-3 w-1/2 rounded-pill" />
        </div>
      ))}
    </div>
  );
}

function MessageRow({
  message,
  selected,
  onToggleSelected,
  onSaveProduct,
  onCheckPrice,
  onRetry,
  onRefine,
  onCompareTop,
  onFollowUp,
  showFollowUps,
}: {
  message: ChatMessage;
  selected: string[];
  onToggleSelected: (id: string) => void;
  onSaveProduct?: (p: Product) => void;
  onCheckPrice?: (name: string) => void;
  onRetry?: () => void;
  onRefine?: (hint: string) => void;
  onCompareTop?: (ids: string[]) => void;
  onFollowUp?: (text: string) => void;
  showFollowUps?: boolean;
}) {
  const user = message.role === "user";
  const products = message.products ?? [];
  const productUrls = new Set(
    products.flatMap((p) => [p.productUrl, p.sourceUrl]).filter((u): u is string => !!u),
  );
  const extraSources = (message.sources ?? [])
    .filter((s) => s.url && !productUrls.has(s.url))
    .slice(0, 6);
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
        {products.length ? (
          <ProductStrip
            products={products}
            sources={message.sources}
            selected={selected}
            onToggle={onToggleSelected}
            onSearch={(name) => onCheckPrice?.(name)}
            onSave={onSaveProduct}
          />
        ) : null}
        {extraSources.length ? (
          <div className="w-full rounded-msg bg-well px-3 py-2">
            <h4 className="text-xxs font-bold uppercase tracking-[0.08em] text-ink-soft">Sources</h4>
            <ul className="mt-1 flex flex-col gap-1">
              {extraSources.map((s) => (
                <li key={s.url} className="min-w-0 truncate text-xxs leading-snug">
                  <a
                    href={s.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-navy underline underline-offset-2"
                  >
                    {s.title || s.url}
                  </a>
                  <span className="text-ink-soft"> — {hostOfUrl(s.url)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {showFollowUps && products.length && (onCompareTop || onFollowUp) ? (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Follow-up suggestions">
            {products.length >= 2 && onCompareTop ? (
              <button
                type="button"
                className="clay-btn rounded-pill px-3 py-1.5 text-xs font-bold"
                onClick={() => onCompareTop(products.slice(0, 2).map((p) => p.id))}
              >
                Compare top 2
              </button>
            ) : null}
            {onFollowUp ? (
              <>
                <button
                  type="button"
                  className="clay-btn rounded-pill px-3 py-1.5 text-xs font-bold"
                  onClick={() => onFollowUp("Show cheaper options for these")}
                >
                  Cheaper options
                </button>
                <button
                  type="button"
                  className="clay-btn rounded-pill px-3 py-1.5 text-xs font-bold"
                  onClick={() => onFollowUp("Prioritize battery life")}
                >
                  Prioritize battery
                </button>
              </>
            ) : null}
          </div>
        ) : null}
        {message.productsNote ? (
          <p className="max-w-[min(38rem,88%)] rounded-msg bg-well px-4 py-2.5 text-xs leading-snug text-ink-soft" role="note">
            {message.productsNote}
          </p>
        ) : null}
        {message.refinementHint && onRefine ? (
          <button
            type="button"
            onClick={() => onRefine(message.refinementHint!)}
            className="clay-btn self-start rounded-pill px-4 py-2 text-sm font-bold"
            aria-label="Refine search with suggested query"
          >
            Refine search
          </button>
        ) : null}
        {message.failed && onRetry ? (
          <button type="button" onClick={onRetry} className="clay-btn self-start rounded-pill px-4 py-2 text-sm font-bold" aria-label="Retry the previous request">
            Retry
          </button>
        ) : null}
      </div>
    </li>
  );
}

function hostOfUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "source";
  }
}

export function ChatMessages({
  messages,
  pending,
  selected = [],
  onToggleSelected = () => {},
  onSaveProduct,
  onCheckPrice,
  onRetry,
  onRefine,
  onCompareTop,
  onFollowUp,
}: {
  messages: ChatMessage[];
  pending: boolean;
  selected?: string[];
  onToggleSelected?: (id: string) => void;
  onSaveProduct?: (p: Product) => void;
  onCheckPrice?: (name: string) => void;
  onRetry?: () => void;
  onRefine?: (hint: string) => void;
  onCompareTop?: (ids: string[]) => void;
  onFollowUp?: (text: string) => void;
}) {
  return (
    <ol
      role="log"
      aria-label="Conversation"
      aria-live="polite"
      className="mx-auto flex w-full max-w-3xl flex-col gap-5"
    >
      {messages.map((m, i) => (
        <MessageRow
          key={m.id}
          message={m}
          selected={selected}
          onToggleSelected={onToggleSelected}
          onSaveProduct={onSaveProduct}
          onCheckPrice={onCheckPrice}
          onRetry={onRetry}
          onRefine={onRefine}
          onCompareTop={onCompareTop}
          onFollowUp={onFollowUp}
          showFollowUps={!pending && i === messages.length - 1 && !m.failed}
        />
      ))}
      {pending && <TypingRow />}
      <li aria-hidden="true" className="h-1" />
    </ol>
  );
}
