"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatMessages } from "@/components/chat-messages";
import { ComparePanel } from "@/components/compare-panel";
import { Composer } from "@/components/composer";
import { getDemoReply, type ChatMessage, type SourceRef } from "@/components/demo";
import { Header } from "@/components/header";
import { PrefsPanel } from "@/components/prefs-panel";
import { RichText } from "@/components/rich-text";
import { WishlistPanel } from "@/components/wishlist-panel";
import { Welcome } from "@/components/welcome";
import { useStoreState } from "@/lib/store/use-store-state";
import { strictBudgetInr } from "@/lib/products/intent";
import type { ShoppingPrefs } from "@/lib/prefs";
import type { Product, PriceHistoryPoint } from "@/lib/products/schema";
import type { WishlistItem } from "@/lib/store/user-store";

interface ApiBody {
  reply?: {
    text: string;
    card: ChatMessage["card"] | null;
  };
  products?: unknown;
  productsLimited?: boolean;
  sources?: unknown;
  degraded?: string[];
  error?: string;
}

const STATUS_LABELS = ["Analyzing requirements", "Searching the live web", "Comparing evidence", "Writing the summary"];

export default function Home() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pending, setPending] = useState(false);
  const [statusLabel, setStatusLabel] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [panel, setPanel] = useState<"none" | "prefs" | "wishlist">("none");
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const replyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastFailed = useRef<{ message: string; history: ChatMessage[] } | null>(null);
  const nextId = useRef(0);
  /** Last explicitly stated budget (INR) carried forward so follow-ups that
     omit a budget don't lose the original constraint (Part 3 / #11). */
  const lastBudgetInr = useRef<number | null>(null);
  /** Text currently being streamed from the server (not yet committed to messages). */
  const [streamingText, setStreamingText] = useState("");
  const { mode, remoteNote, prefs, wishlist, store, refresh } = useStoreState();

  const stopTimers = useCallback(() => {
    if (replyTimer.current) clearTimeout(replyTimer.current);
    if (statusTimer.current) clearInterval(statusTimer.current);
    replyTimer.current = null;
    statusTimer.current = null;
  }, []);

  const fetchReply = useCallback(
    async (
      text: string,
      history: ChatMessage[],
      options: {
        budgetOverride?: string | null;
        products?: Product[];
        stream?: boolean;
        onChunk?: (chunk: string) => void;
      } = {},
    ) => {
      // Carry forward the last stated budget when the current message omits one,
      // so follow-ups preserve the original constraint. The current message's
      // own budget always wins.
      const messageBudget = strictBudgetInr(text);
      if (messageBudget !== null) lastBudgetInr.current = messageBudget;
      const rawBudget = options.budgetOverride ?? lastBudgetInr.current;
      const effectiveBudget: string | null =
        rawBudget === null || rawBudget === undefined
          ? null
          : typeof rawBudget === "number"
            ? `₹${rawBudget.toLocaleString("en-IN")}`
            : rawBudget;
      const mergedPrefs: ShoppingPrefs = { ...prefs, budget: effectiveBudget ?? prefs.budget ?? null };

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message: text,
          history: history.slice(-6).map((m) => ({ role: m.role, content: m.text })),
          prefs: mergedPrefs,
          products: options.products,
          stream: options.stream,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "The assistant could not answer. Retry in a moment.");
      }

      // SSE streaming path: text arrives chunk-by-chunk, final payload on the `data` event.
      if (options.stream && options.onChunk && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let finalData: ApiBody | null = null;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          // Process complete SSE events (separated by blank lines).
          while (true) {
            const eventEnd = buffer.indexOf("\n\n");
            if (eventEnd === -1) break;
            const eventBlock = buffer.slice(0, eventEnd);
            buffer = buffer.slice(eventEnd + 2);

            let eventType: string | null = null;
            let eventPayload = "";
            for (const line of eventBlock.split("\n")) {
              if (line.startsWith("event: ")) eventType = line.slice(7);
              else if (line.startsWith("data: ")) eventPayload += line.slice(6) + "\n";
            }
            eventPayload = eventPayload.trimEnd();

            if (eventType === "text" && eventPayload) {
              try {
                options.onChunk(JSON.parse(eventPayload).chunk);
              } catch {
                /* ignore malformed chunk */
              }
            } else if (eventType === "data" && eventPayload) {
              try {
                finalData = JSON.parse(eventPayload);
              } catch {
                /* ignore malformed final payload */
              }
            } else if (eventType === "done") {
              break;
            }
          }

          if (finalData) break;
        }

        if (!finalData) throw new Error("Stream ended without final data.");
        return finalData;
      }

      const data = (await res.json()) as ApiBody;
      if (!data.reply) throw new Error(data.error || "The assistant could not answer. Retry in a moment.");
      return data;
    },
    [prefs],
  );

  // Extract refinement hint from degraded array (e.g., "refinement: Try a more specific search...")
  const extractRefinementHint = (degraded: string[] | undefined): string | null => {
    if (!degraded) return null;
    const hint = degraded.find((d) => d.startsWith("refinement: "));
    return hint ? hint.slice("refinement: ".length) : null;
  };

  // Responses carry already-normalized products straight from the API —
  // only harden the URL for rendering, never re-run the raw-lead mapper.
  const deliver = useCallback((reply: { text: string; card?: ChatMessage["card"] | null; products?: unknown; productsLimited?: boolean; sources?: unknown }, degraded: string[] | undefined, failed = false) => {
    const safeUrl = (u: unknown) => (typeof u === "string" && /^https?:\/\//i.test(u) ? u : null);
    const products = Array.isArray(reply.products)
      ? (reply.products as Record<string, unknown>[])
          .filter((p) => typeof p.name === "string" && typeof p.id === "string")
          .map((p) => ({ ...(p as unknown as Product), productUrl: safeUrl(p.productUrl), sourceUrl: safeUrl(p.sourceUrl), imageUrl: safeUrl(p.imageUrl), price: typeof p.price === "string" ? p.price : null }))
      : [];
    const sources: SourceRef[] = Array.isArray(reply.sources)
      ? (reply.sources as Record<string, unknown>[])
          .filter((s) => typeof s.title === "string")
          .map((s) => ({
            title: String(s.title),
            url: safeUrl(s.url) ?? "",
            snippet: typeof s.snippet === "string" ? s.snippet : undefined,
            retrievedAt: typeof s.retrievedAt === "string" ? s.retrievedAt : undefined,
            price: typeof s.price === "string" ? s.price : undefined,
          }))
      : [];
    const refinementHint = extractRefinementHint(degraded);
    const productsNote =
      !products.length && reply.productsLimited
        ? "The live web search returned results, but none of them were individual product pages I could present as cards — no fabricated products. The source links above are the real leads."
        : undefined;
    setMessages((m) => [
      ...m,
      { id: ++nextId.current, role: "assistant", text: reply.text, card: reply.card ?? undefined, products, sources, productsNote, failed, refinementHint },
    ]);
  }, []);

  /* Follow-up path: resubmit validated products for a deterministic re-rank
     without re-searching. "ver" strips to source-stated fields only. */
  const fetchRerank = useCallback(async (text: string, products: Product[]) => {
    const ver = (u: unknown) => (typeof u === "string" && /^https?:\/\//i.test(u) ? u : null);
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message: text,
        history: messages.slice(-6).map((m) => ({ role: m.role, content: m.text })),
        prefs,
        products: products.slice(0, 5).map((p) => ({
          name: p.name,
          productUrl: ver(p.productUrl),
          sourceUrl: ver(p.sourceUrl),
          imageUrl: ver(p.imageUrl),
          price: p.price,
          retailer: p.retailer,
          retrievedAt: p.retrievedAt,
          sourceId: p.sourceId,
        })),
      }),
    });
    const data = (await res.json()) as ApiBody;
    if (!res.ok || !data.reply) throw new Error(data.error || "The assistant could not answer. Retry in a moment.");
    return data;
  }, [messages, prefs]);

  const sendProducts = useCallback(
    async (text: string, products: Product[]) => {
      if (pending || !products.length) return;
      const history = messages;
      setMessages((m) => [...m, { id: ++nextId.current, role: "user", text }]);
      lastFailed.current = { message: text, history };
      setPending(true);
      setStatusLabel(STATUS_LABELS[0]);
      let step = 0;
      statusTimer.current = setInterval(() => {
        step = Math.min(step + 1, STATUS_LABELS.length - 1);
        setStatusLabel(STATUS_LABELS[step] ?? null);
      }, 2600);
      try {
        const reply = await fetchRerank(text, products);
        stopTimers();
        lastFailed.current = null;
        deliver({ text: reply.reply?.text ?? "Empty response.", card: reply.reply?.card ?? null, products: reply.products, sources: reply.sources, productsLimited: reply.productsLimited }, reply.degraded);
      } catch (err) {
        stopTimers();
        deliver({ text: `**${err instanceof Error ? err.message : "Something went wrong."}**`, card: null, products: [] }, undefined, true);
      } finally {
        setPending(false);
        setStatusLabel(null);
      }
    },
    [pending, messages, fetchRerank, deliver, stopTimers],
  );

  const send = useCallback(
    async (text: string, retried = false) => {
      if (pending) return; // duplicate-submit prevention
      const history = messages;
      if (!retried) setMessages((m) => [...m, { id: ++nextId.current, role: "user", text }]);
      lastFailed.current = { message: text, history };
      setStreamingText("");
      setPending(true);
      setStatusLabel(STATUS_LABELS[0]);
      let step = 0;
      statusTimer.current = setInterval(() => {
        step = Math.min(step + 1, STATUS_LABELS.length - 1);
        setStatusLabel(STATUS_LABELS[step] ?? null);
      }, 2600);

      try {
        const reply = await fetchReply(text, history, {
          stream: true,
          onChunk: (chunk) => setStreamingText((prev) => prev + chunk),
        });
        stopTimers();
        lastFailed.current = null;
        setStreamingText("");
        deliver(reply.reply ? { text: reply.reply.text, card: reply.reply.card, products: reply.products, sources: reply.sources, productsLimited: reply.productsLimited } : { text: "Empty response.", card: null }, reply.degraded);
      } catch (err) {
        stopTimers();
        setStreamingText("");
        const msg = err instanceof Error ? err.message : "Something went wrong.";
        if (/No API credentials configured/i.test(msg) || /not configured/i.test(msg)) {
          const demo = getDemoReply(text);
          deliver({ text: `${demo.text}\n\n_(demo mode — clear setup message was: "${msg}")_`, card: null }, undefined);
        } else {
          deliver({ text: `**${msg}**`, card: null, products: [] }, undefined, true);
        }
      } finally {
        setPending(false);
        setStatusLabel(null);
      }
    },
    [pending, messages, fetchReply, deliver, stopTimers],
  );

  const retry = useCallback(() => {
    const failed = lastFailed.current;
    if (!failed || pending) return;
    setMessages((m) => m.filter((x) => !x.failed));
    void send(failed.message, true);
  }, [pending, send]);

  const newChat = useCallback(() => {
    stopTimers();
    lastFailed.current = null;
    setMessages([]);
    setSelected([]);
    setPending(false);
    setStatusLabel(null);
  }, [stopTimers]);

  // Latest non-empty product set powers compare + wishlist actions.
  const latestProducts = useMemo<Product[]>(
    () => [...messages].reverse().find((m) => m.products?.length)?.products ?? [],
    [messages],
  );
  const selectedProducts = useMemo(
    () => latestProducts.filter((p) => selected.includes(p.id)),
    [latestProducts, selected],
  );

  const toggleSelected = useCallback((id: string) => {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= 4 ? s : [...s, id]));
  }, []);

  const makeOnCheck = useCallback(
    () => async (item: WishlistItem): Promise<{ checked?: boolean; observation?: PriceHistoryPoint; message?: string; error?: string } | null> => {
      setCheckingId(item.product.id);
      try {
        const res = await fetch("/api/price-check", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ query: item.product.name }),
        });
        const data = (await res.json()) as { checked?: boolean; observation?: PriceHistoryPoint; message?: string; error?: string };
        if (data.observation) {
          store.recordObservation(item.product.id, data.observation);
          refresh();
        }
        return data;
      } catch {
        return { error: "Live price check failed; try again shortly." };
      } finally {
        setCheckingId(null);
      }
    },
    [refresh, store],
  );

  const saveWishlist = useCallback((product: Product) => {
    store.addToWishlist(product);
    refresh();
  }, [refresh, store]);

  // Strip "↻" runs a bounded manual price check and appends the honest result.
  const checkPrice = useCallback(async (name: string) => {
    const id = ++nextId.current;
    setMessages((m) => [...m, { id, role: "user", text: `check the current price of ${name}` }]);
    setPending(true);
    try {
      const res = await fetch("/api/price-check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: name }),
      });
      const data = (await res.json()) as { checked?: boolean; observation?: PriceHistoryPoint; message?: string; error?: string };
      const lines: string[] = [];
      if (data.error) lines.push(`**${data.error}**`);
      else if (data.checked) {
        const o = data.observation;
        lines.push(
          o?.price
            ? `Latest for **${name}**: **${o.price}** (source-stated) · checked ${new Date(o.observedAt).toLocaleString("en-IN")}${o.sourceUrl ? ` · [source](${o.sourceUrl})` : ""}`
            : `The source does not state a current price for **${name}** — "Price not verified."`,
        );
      } else lines.push(data.message ?? "No price information found right now.");
      setMessages((m) => [...m, { id: ++nextId.current, role: "assistant", text: lines.join("\n") }]);
    } catch {
      setMessages((m) => [...m, { id: ++nextId.current, role: "assistant", text: "**Live price check failed; try again shortly.**" }]);
    } finally {
      setPending(false);
    }
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduced ? "auto" : "smooth" });
  }, [messages, pending, statusLabel]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Header
        onNewChat={newChat}
        prefs={{ onOpen: () => setPanel((p) => (p === "prefs" ? "none" : "prefs")), badge: mode }}
        wishlist={{ onOpen: () => setPanel((p) => (p === "wishlist" ? "none" : "wishlist")), badge: "wishlist" }}
      />

      <main className="flex min-h-0 flex-1 flex-col">
        <div ref={scrollRef} className="min-h-0 w-full flex-1 overflow-y-auto">
          {panel === "prefs" ? (
            <div className="mx-auto max-w-3xl px-4 py-3 sm:px-6">
                  <PrefsPanel
                    mode={mode}
                    remoteNote={remoteNote}
                prefs={prefs}
                onClose={() => setPanel("none")}
                onSave={(p) => {
                  store.savePrefs(p);
                  refresh();
                }}
              />
            </div>
          ) : null}
          {panel === "wishlist" ? (
            <div className="mx-auto max-w-3xl px-4 py-3 sm:px-6">
                  <WishlistPanel
                    items={wishlist}
                    mode={mode}
                    remoteNote={remoteNote}
                onClose={() => setPanel("none")}
                onRemove={(id) => {
                  store.removeFromWishlist(id);
                  refresh();
                }}
                onTarget={(id, t) => {
                  store.setTargetPrice(id, t);
                  refresh();
                }}
                onCheck={makeOnCheck()}
                checking={checkingId}
              />
            </div>
          ) : null}
          {messages.length === 0 && !pending ? (
            <Welcome onPrompt={(t) => send(t)} busy={pending} />
          ) : (
            <div className="px-4 py-6 sm:px-6 sm:pt-4 sm:pb-2">
              <ChatMessages
                messages={messages}
                pending={pending}
                selected={selected}
                onToggleSelected={toggleSelected}
                onSaveProduct={saveWishlist}
                onCheckPrice={checkPrice}
                onRetry={retry}
                onRefine={(hint) => send(hint)}
                onCompareTop={(ids) => setSelected(ids.slice(0, 4))}
                onFollowUp={(text) => send(text)}
              />
              {streamingText && pending ? (
                <ol aria-label="Streaming reply" className="mx-auto flex w-full max-w-3xl flex-col">
                  <li className="msg-in flex gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[radial-gradient(circle_at_33%_28%,#FFFFFF_0%,#FFFDF9_45%,#EDE5D6_80%,#D3C7B3_100%)] shadow-raised-sm" aria-hidden="true">
                      <span className="text-clay-deep">O</span>
                    </span>
                    <div className="flex min-w-0 flex-col items-start max-w-[min(42rem,88%)]">
                      <div className="bubble-assist rounded-msg px-4 py-3 text-md leading-relaxed sm:px-5 sm:py-3.5 sm:text-base">
                        <RichText text={streamingText} />
                        <span className="typing-dot" style={{ animationDelay: "140ms" }} />
                        <span className="typing-dot" style={{ animationDelay: "280ms" }} />
                        <span className="typing-dot" style={{ animationDelay: "420ms" }} />
                      </div>
                    </div>
                  </li>
                </ol>
              ) : null}
              {selectedProducts.length >= 2 ? (
                <div className="mx-auto max-w-3xl px-1 pb-4">
                  <ComparePanel
                    products={selectedProducts}
                    requirements={prefs.mustHaves}
                    budget={prefs.budget ?? undefined}
                    category={prefs.categories[0] ?? "gadgets"}
                    onClose={() => setSelected([])}
                    onPriority={(label) => {
                      // Re-rank the SAME validated candidates per the new
                      // priority — a fresh search would drop the evidence.
                      void sendProducts(`freshen my comparison, ${label} first`, latestProducts);
                      setSelected([]);
                    }}
                  />
                </div>
              ) : null}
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
