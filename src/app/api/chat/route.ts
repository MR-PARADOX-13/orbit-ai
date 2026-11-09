import { NextResponse } from "next/server";
import { getProviderStatus } from "@/lib/agents/provider-config";
import { runPipeline, userFacingError } from "@/lib/agents/pipeline";
import { LLMError } from "@/lib/agents/llm-client";
import { parsePrefs } from "@/lib/prefs";
import { normalizeProduct, dedupeProducts, type Product } from "@/lib/products/schema";
import type { LLMHistoryItem } from "@/lib/agents/orchestrator-types";
import { rateLimitChat, rateLimitHeaders } from "@/lib/security/rate-limiter";


interface ChatRequest {
  message?: unknown;
  history?: unknown;
  prefs?: unknown;
  /** Validated candidates from the client for follow-up RE-RANKS ("prioritize
      X" on an existing comparison). Re-normalized server-side — never trusted. */
  products?: unknown;
  /** When true, the answer text is streamed as Server-Sent Events; products and
      metadata arrive as a final `data` event. Defaults to plain JSON. */
  stream?: unknown;
}

/* SSE helpers: encode a single event, then stream text in small chunks so the
   UI can render a typing effect while the pipeline result is already ready. */
const encoder = new TextEncoder();
const SSE_CHUNK_DELAY_MS = 15;

function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function* chunkText(text: string): Generator<string> {
  // Split on whitespace so each "word" (including its trailing space) is a chunk.
  const parts = text.split(/(\s+)/);
  for (const p of parts) {
    if (p.length) yield p;
  }
}

/* Re-normalize every candidate through the same row rules as live leads:
   URLs re-validated, prices re-checked, no client-invented fields survive. */
function validClientProducts(v: unknown): Product[] {
  if (!Array.isArray(v)) return [];
  const out = v
    .filter((o): o is Record<string, unknown> => typeof o === "object" && o !== null)
    .map((o) =>
      normalizeProduct(
        {
          title: o.name,
          url: o.productUrl ?? o.sourceUrl,
          price: o.price,
          vendor: o.retailer,
          retrievedAt: o.retrievedAt,
          imageUrl: o.imageUrl,
        },
        typeof o.sourceId === "string" ? o.sourceId.slice(0, 40) : "client",
      ),
    )
    .filter((p) => p.productUrl !== null && p.name !== "Unknown product");
  return dedupeProducts(out).slice(0, 5);
}

function validHistory(h: unknown): LLMHistoryItem[] {
  if (!Array.isArray(h)) return [];
  return h
    .filter(
      (it): it is { role: "user" | "assistant"; content: string } =>
        typeof it === "object" &&
        it !== null &&
        ((it as { role?: unknown }).role === "user" ||
          (it as { role?: unknown }).role === "assistant") &&
        typeof (it as { content?: unknown }).content === "string" &&
        String((it as { content?: unknown }).content).length > 0,
    )
    .slice(0, 8)
    .map((it) => ({ role: it.role, content: String(it.content).slice(0, 2000) }));
}

export async function POST(req: Request) {
  // Rate limiting
  const rateLimit = await rateLimitChat(req);
  const rlHeaders = rateLimitHeaders(rateLimit);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Please wait before sending more requests." },
      { status: 429, headers: rlHeaders }
    );
  }

  const contentLength = req.headers.get("content-length");
  if (contentLength && Number(contentLength) > 1_000_000) {
    return NextResponse.json({ error: "Request body too large." }, { status: 413, headers: rlHeaders });
  }

  let body: ChatRequest;
  try {
    body = (await req.json()) as ChatRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400, headers: rlHeaders });
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > 4000) {
    return NextResponse.json({ error: "Message must be 1–4000 characters." }, { status: 400, headers: rlHeaders });
  }
  const history = validHistory(body.history);
  // Server-side validation: prefs are advisory context, always sanitized.
  const prefs = parsePrefs(body.prefs);

  // Missing-key case: clear configuration error, no crash
  const status = getProviderStatus();
  if (!status.diagnostics.ok) {
    return NextResponse.json({ error: status.diagnostics.message }, { status: 503, headers: rlHeaders });
  }

  // Enforce 90s hard deadline for the entire pipeline
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 90_000);

  try {
    const out = await runPipeline({
      message,
      history,
      prefs,
      products: validClientProducts(body.products),
    });

    clearTimeout(timeoutId);

    const wantsStream = body.stream === true;

    if (wantsStream) {
      const stream = new ReadableStream({
        async start(controller) {
          const enqueue = (event: string, data: unknown) => {
            controller.enqueue(encoder.encode(sseEvent(event, data)));
          };
          try {
            // Stream the answer text in small chunks for a typing effect.
            for (const chunk of chunkText(out.answer)) {
              enqueue("text", { chunk });
              await new Promise((r) => setTimeout(r, SSE_CHUNK_DELAY_MS));
            }
            // Final structured payload: products, sources, usage, card, degraded.
            enqueue("data", {
              reply: { text: out.answer, card: out.card },
              degraded: out.status === "degraded" ? out.degradeReason : undefined,
              usage: out.usage,
              products: out.products,
              productsLimited: out.productsLimited ?? false,
              sources: out.sources,
            });
            enqueue("done", null);
          } catch {
            enqueue("error", { message: "Stream interrupted." });
          } finally {
            controller.close();
          }
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          "content-type": "text/event-stream",
          "cache-control": "no-cache, no-transform",
          "connection": "keep-alive",
          ...rlHeaders,
        },
      });
    }

    return NextResponse.json({
      reply: {
        text: out.answer,
        card: out.card,
      },
      degraded: out.status === "degraded" ? out.degradeReason : undefined,
      usage: out.usage,
      products: out.products,
      productsLimited: out.productsLimited ?? false,
      sources: out.sources,
    }, { headers: rlHeaders });
  } catch (err) {
    clearTimeout(timeoutId);
    const kind: LLMError["kind"] = err instanceof LLMError ? err.kind : "provider";
    const code = kind === "timeout" ? 504 : kind === "rate-limit" ? 429 : 502;
    return NextResponse.json(
      { error: userFacingError(err instanceof LLMError ? err : new LLMError(kind, "Provider failure")) },
      { status: code, headers: rlHeaders }
    );
  }
}
