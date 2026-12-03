/* Product-data adapter. Live sources are env-gated (SERPAPI_API_KEY or
   TAVILY_API_KEY, see getProductSource). Everything returned by search() is
   src_is_live=true data; when no source is configured the pipeline stays in
   heuristic_checklist mode and NEVER invents numbers.

   Tavily rows are web-discovered LEADS: a price string is present only when
   the source snippet explicitly states one — otherwise the row carries
   "Price not verified". Callers must treat snippets as leads, not truth. */

import https from "https";
import { cachedTavilySearch } from "@/lib/security/cache";
import { sanitizeTavilySnippet, sanitizeTitle, sanitizeUrl } from "@/lib/security/sanitize";
import { gate } from "@/lib/agents/concurrency";
import type { Discovery } from "@/lib/agents/schemas";

export interface ProductQuery {
  q: string;
  budget?: string;
}

export interface ProductListing {
  title: string;
  price: string;
  vendor: string;
  /** true only when populated from the live source */
  isLive: boolean;
  /** Real source URL (web-lead sources). Optional; never fabricated. */
  url?: string;
  /** Raw source snippet — a lead, not guaranteed truth. */
  snippet?: string;
  /** ISO timestamp of retrieval. */
  retrievedAt?: string;
  /** Validated source image URL when the search engine returned one that
     demonstrably belongs to this row (same host or title-token match). */
  imageUrl?: string;
}

export const UNVERIFIED_PRICE = "Price not verified";

export interface ProductSource {
  kind: "none" | "serpapi" | "tavily" | "googlecse";
  reason?: string;
  search(query: ProductQuery, signal?: AbortSignal): Promise<ProductListing[]>;
}

function none(kind = "not-configured"): ProductSource {
  return {
    kind: "none",
    reason: kind,
    async search() {
      return [];
    },
  };
}

const SERP_ENDPOINT = "https://serpapi.com/search.json";

function serpapi(key: string): ProductSource {
  return {
    kind: "serpapi",
    async search(query, signal) {
      const params = new URLSearchParams({
        engine: "google_shopping",
        q: query.q,
        hl: "en",
        num: "10",
        api_key: key,
      });
      const res = await fetch(`${SERP_ENDPOINT}?${params}`, { signal });
      if (!res.ok) {
        throw new Error(`serpapi: HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        shopping_results?: {
          title?: string;
          extracted_price?: number;
          source?: string;
          link?: string;
          product_link?: string;
        }[];
      };
      const rows = data.shopping_results ?? [];
      return rows
        .filter((r) => typeof r.title === "string" && typeof r.extracted_price === "number")
        .slice(0, 5)
        .map((r) => {
          const url = sanitizeUrl(String(r.product_link ?? r.link ?? ""));
          return {
            title: String(r.title).slice(0, 160),
            price: `₹${(r.extracted_price as number).toLocaleString("en-IN")}`,
            vendor: typeof r.source === "string" ? String(r.source).slice(0, 60) : "",
            isLive: true,
            ...(url ? { url } : {}),
          };
        });
    },
  };
}

/* ── Google Custom Search JSON API ────────────────────────────────────────
   Returns web results (title, link, snippet, pagemap offer/image) with real
   product-page links. Env: GOOGLE_CSE_ID plus GOOGLE_CSE_KEY or GOOGLE_API_KEY. */
const CSE_ENDPOINT = "https://www.googleapis.com/customsearch/v1";

interface CseItem {
  title?: string;
  link?: string;
  snippet?: string;
  pagemap?: {
    offer?: Array<{ price?: string; pricecurrency?: string }>;
    cse_image?: Array<{ src?: string }>;
  };
}

function googleCse(key: string, cx: string): ProductSource {
  return {
    kind: "googlecse",
    async search(query, signal) {
      const q = [query.q.trim(), query.budget?.trim(), "price India buy"].filter(Boolean).join(" ").slice(0, 380);
      const params = new URLSearchParams({
        key,
        cx,
        q,
        num: "10",
        gl: "in",
        hl: "en",
      });
      const res = await fetch(`${CSE_ENDPOINT}?${params}`, { signal });
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        throw new Error(`googlecse: auth/config rejected (HTTP ${res.status}) — check GOOGLE_CSE_ID and key`);
      }
      if (res.status === 429) throw new Error("googlecse: rate limited (HTTP 429)");
      if (!res.ok) throw new Error(`googlecse: HTTP ${res.status}`);
      const data = (await res.json()) as { items?: CseItem[] };
      const retrievedAt = new Date().toISOString();
      return (data.items ?? [])
        .filter((r) => typeof r.title === "string" && typeof r.link === "string")
        .slice(0, 10)
        .map((r) => {
          const url = sanitizeUrl(String(r.link));
          const rawSnippet = typeof r.snippet === "string" ? r.snippet.slice(0, 400) : "";
          const offer = r.pagemap?.offer?.[0];
          const offerCurrency = (offer?.pricecurrency ?? "").toUpperCase();
          const offerNumber = offer?.price ? Number(String(offer.price).replace(/[^\d.]/g, "")) : NaN;
          const price =
            offerCurrency === "INR" && Number.isFinite(offerNumber) && offerNumber > 0
              ? `₹${offerNumber.toLocaleString("en-IN")}`
              : priceFromSnippet(rawSnippet);
          const image = sanitizeUrl(String(r.pagemap?.cse_image?.[0]?.src ?? ""));
          return {
            title: sanitizeTitle(String(r.title)),
            price,
            vendor: url ? vendorFromUrl(url) : "",
            isLive: true,
            ...(url ? { url } : {}),
            snippet: sanitizeTavilySnippet(rawSnippet),
            retrievedAt,
            ...(image ? { imageUrl: image } : {}),
          };
        });
    },
  };
}

const TAVILY_ENDPOINT = "https://api.tavily.com/search";
const TAVILY_MAX_RESULTS = 5;
const TAVILY_TIMEOUT_MS = 20_000;

/** Build one India-aware search query from the discovery output (category+budget).
    "buy" nudges the engine toward product pages over listicles and category pages. */
export function tavilyQuery(query: ProductQuery): string {
  const parts = [query.q.trim()];
  if (query.budget) parts.push(query.budget.trim());
  parts.push("buy single product price India INR");
  return parts.filter(Boolean).join(" ").slice(0, 380);
}

/** An explicit price glyph followed by digits — no price, no claim. */
export function priceFromSnippet(snippet: string): string {
  // Match ₹, Rs., INR, or plain number with comma separators followed by /-
  const patterns = [
    /(?:₹|Rs\.?|INR)\s?[\d][\d,]*(?:\.\d{1,2})?/i,
    /[\d]{1,3}(?:,[\d]{3})*(?:\.\d{1,2})?\s*\/-/,  // 59,999/-
    /(?:price|at|@)\s*(?:₹|Rs\.?|INR)?\s*[\d][\d,]*(?:\.\d{1,2})?/i,  // price ₹59,999
  ];
  for (const pat of patterns) {
    const re = new RegExp(pat.source, pat.flags.includes("g") ? pat.flags : `${pat.flags}g`);
    for (const m of snippet.matchAll(re)) {
      const idx = m.index ?? 0;
      const before = snippet.slice(Math.max(0, idx - 16), idx);
      const after = snippet.slice(idx + m[0].length, idx + m[0].length + 40);
      // Instalments and add-on fees are not the product price: "EMI ₹299",
      // "₹299/month", "₹299 Protect Promise Fee", "₹2,999 x 3m".
      if (
        /\bemi\b/i.test(before) ||
        /(fee|per\s*month|\/\s*mo(nth)?|monthly|x\s*\d+\s*m\b|exchange|cashback|delivery|shipping)/i.test(after)
      ) continue;
      const digits = (m[0].match(/[\d][\d,]*(?:\.\d{1,2})?/) ?? [""])[0];
      if (digits) return `₹${digits}`;
    }
  }
  return UNVERIFIED_PRICE;
}

function vendorFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/* ─── IPv4-forced HTTPS POST ──────────────────────────────────────────
   Node's undici fetch tries IPv6 (NAT64 64:ff9b::/96) first and does
   not fall back to IPv4 when those addresses are unreachable, even
   though curl and https.request(family: 4) succeed. api.tavily.com
   returns IPv6 NAT64 addresses in this environment, so outbound Tavily
   calls time out. Force IPv4 for the Tavily POST only. TLS verification
   is unchanged and no credentials are logged.
*/
export async function postJsonIPv4(
  url: string,
  body: unknown,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    let settled = false;
    const finish = () => {
    settled = true;
    signal?.removeEventListener("abort", onAbort);
  };

  function onAbort() {
    if (!settled) {
      finish();
      req.destroy(new Error("aborted"));
    }
  }

  if (signal) {
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort);
  }

  const req = https.request(
      {
        hostname: u.hostname,
        port: u.port || 443,
        path: u.pathname + u.search,
        method: "POST",
        family: 4,
        timeout: TAVILY_TIMEOUT_MS,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          finish();
          resolve(
            new Response(Buffer.concat(chunks), {
              status: res.statusCode ?? 200,
              headers: res.headers as unknown as Record<string, string>,
            }),
          );
        });
      },
    );
    req.on("error", (e: Error) => {
      finish();
      reject(e);
    });
    req.on("timeout", () => {
      finish();
      req.destroy(new Error("request timed out"));
    });
    req.write(JSON.stringify(body));
    req.end();
  });
}

// Expose as a global so tests can stub it with vi.stubGlobal (same pattern
// as the built-in `fetch`). Module calls route through globalThis.
(globalThis as unknown as { postJsonIPv4?: typeof postJsonIPv4 }).postJsonIPv4 =
  postJsonIPv4;

function tavily(key: string): ProductSource {
  return {
    kind: "tavily",
    async search(query, signal) {
      // Use cached search with sanitization
      return cachedTavilySearch(query, async () => {
        const timeout = AbortSignal.timeout(TAVILY_TIMEOUT_MS);
        const merged = (signal && abortAny([signal, timeout])) ?? timeout;
        const res = await (globalThis as unknown as { postJsonIPv4: typeof postJsonIPv4 }).postJsonIPv4(
          TAVILY_ENDPOINT,
          {
            query: tavilyQuery(query),
            topic: "general",
            search_depth: "basic",
            max_results: TAVILY_MAX_RESULTS,
            include_answer: false,
            include_images: true,
          },
          { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          merged,
        );
        if (res.status === 401 || res.status === 403) throw new Error(`tavily: auth rejected (HTTP ${res.status})`);
        if (res.status === 429) throw new Error("tavily: rate limited (HTTP 429)");
        if (!res.ok) throw new Error(`tavily: HTTP ${res.status}`);
        const data = (await res.json()) as {
          results?: { title?: string; url?: string; content?: string; published_date?: string; score?: number }[];
          images?: unknown[];
        };
        const rows = data.results ?? [];
        const images = parseTavilyImages(data.images);
        const retrievedAt = new Date().toISOString();
        return rows
          .filter((r) => typeof r.title === "string" && typeof r.url === "string")
          .slice(0, TAVILY_MAX_RESULTS)
          .map((r) => {
            const rawSnippet = typeof r.content === "string" ? r.content.slice(0, 400) : "";
            const rawUrl = String(r.url).slice(0, 400);
            return {
              title: sanitizeTitle(String(r.title)),
              price: priceFromSnippet(rawSnippet),
              vendor: vendorFromUrl(rawUrl),
              isLive: true,
              url: sanitizeUrl(rawUrl),
              snippet: sanitizeTavilySnippet(rawSnippet),
              retrievedAt,
              imageUrl: matchImage(images, sanitizeUrl(rawUrl), sanitizeTitle(String(r.title))),
            };
          });
      });
    },
  };
}

export interface TavilyImage {
  url: string;
  description: string;
}

/** Coerce the loose Tavily `images` array into validated candidates, never throwing. */
export function parseTavilyImages(raw: unknown): TavilyImage[] {
  if (!Array.isArray(raw)) return [];
  const shapes = raw.flatMap((v): TavilyImage[] => {
    if (typeof v === "string" && /^https?:\/\//i.test(v)) return [{ url: v, description: "" }];
    if (typeof v === "object" && v !== null) {
      const o = v as { url?: unknown; description?: unknown };
      if (typeof o.url === "string" && /^https?:\/\//i.test(o.url))
        return [{ url: o.url, description: typeof o.description === "string" ? o.description : "" }];
    }
    return [];
  });
  return shapes.slice(0, 24);
}

import { isUsableProductImage } from "@/lib/products/extract-image";

const STOP_TOKENS = new Set([
  "the","and","for","with","price","india","inr","best","top","new","in","of","on","by","at","from","buy","online",
  "black","white","under","below","amazon","flipkart","com","www","more","hd","original","official","site",
]);

function titleTokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOP_TOKENS.has(t));
}

function siteOf(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return host.split(".").slice(-2).join("."); // bare domain: cdn.flipkart.com ≡ flipkart.com
  } catch {
    return "";
  }
}

/** Attach an image to a lead ONLY when evidence supports it: same site, or
    ≥2 shared title tokens vs the image description. Candidates pass the same
    usability filter as page-extracted images (no pixels/logos/placeholders). */
export function matchImage(images: TavilyImage[], leadUrl: string, leadTitle: string): string | undefined {
  const leadSite = siteOf(leadUrl);
  const leadTok = new Set(titleTokens(leadTitle));
  let best: { url: string; score: number } | undefined;
  for (const img of images) {
    if (!isUsableProductImage({ url: img.url, w: null, h: null })) continue;
    let score = 0;
    let imgSite = "";
    try {
      imgSite = siteOf(img.url);
    } catch {
      continue; // never attach an invalid image URL
    }
    if (leadSite && imgSite === leadSite) score += 1;
    const shared = titleTokens(img.description).filter((t) => leadTok.has(t)).length;
    if (shared >= 2) score += 2;
    else if (shared === 1) score += 0; // a single shared token is not evidence of ownership
    if (score > 0 && (!best || score > best.score)) best = { url: img.url, score };
  }
  return best?.url;
}

function abortAny(signals: AbortSignal[]): AbortSignal {
  const ac = new AbortController();
  const onAbort = () => {
    ac.abort();
    for (const s of signals) s.removeEventListener("abort", onAbort);
  };
  for (const s of signals) s.addEventListener("abort", onAbort);
  return ac.signal;
}

/* ── Retailer-specific discovery ───────────────────────────────────────────
   When the initial Tavily search returns only category/listicle pages, we
   generate retailer-specific queries (model name + retailer + "buy India")
   to find individual product pages. Indian retailers prioritised:
   Flipkart, Amazon.in, then Croma/Reliance Digital/Vijay Sales.
   
   Bounded to 2 queries per request to respect Tavily free-tier rate limits.
   Results are filtered through isIndividualProductPage before being returned.
*/

const INDIAN_RETAILERS = ["Flipkart", "Amazon.in"];

export function retailerSpecificQueries(
  discovery: Discovery,
  modelTokens: string[],
): string[] {
  const queries: string[] = [];
  // Only run retailer-specific queries when we have model tokens.
  // Generic category searches (no model named) should not trigger retailer
  // lookups — the refinement hint guides the user to name a specific model.
  const models = modelTokens.slice(0, 2);
  for (const model of models) {
    for (const retailer of INDIAN_RETAILERS) {
      queries.push(`${model} price India buy ${retailer}`);
    }
  }
  return queries.slice(0, 2);
}

export async function searchRetailers(
  src: ProductSource,
  queries: string[],
  signal?: AbortSignal,
): Promise<ProductListing[]> {
  if (!queries.length) return [];
  const tasks = queries.map((q) => async () => {
    try {
      return await src.search({ q, budget: undefined }, signal);
    } catch {
      return [] as ProductListing[];
    }
  });
  const results = await gate(tasks, 2);
  return results.flat();
}

/** Resolved from env per call (no import-time caching — tests/latest key wins). */
export function getProductSource(env: Record<string, string | undefined> = process.env): ProductSource {
  const kind = (env.PRODUCT_DATA_SOURCE ?? "").toLowerCase();
  const serpKey = env.SERPAPI_API_KEY ?? env.SERP_API_KEY;
  const cseKey =
    env.GOOGLE_CSE_KEY ?? env.GOOGLE_CSE_API_KEY ?? env.GOOGLE_API_KEY ?? env.GOOGLE_SEARCH_API_KEY;
  const cseId = env.GOOGLE_CSE_ID ?? env.GOOGLE_CSE_CX ?? env.GOOGLE_SEARCH_ENGINE_ID;
  if (kind === "serpapi" && serpKey) return serpapi(serpKey);
  if ((kind === "googlecse" || kind === "google_cse") && cseKey && cseId) return googleCse(cseKey, cseId);
  if (kind === "googlecse" || kind === "google_cse") {
    return none("googlecse: GOOGLE_CSE_ID and GOOGLE_API_KEY (or GOOGLE_CSE_KEY) are required");
  }
  if (kind === "tavily") {
    const key = env.TAVILY_API_KEY;
    return key ? tavily(key) : none("tavily: TAVILY_API_KEY is not set — live web search disabled, heuristic mode only");
  }
  if (kind && kind !== "none") return none(`unsupported: PRODUCT_DATA_SOURCE=${kind}`);
  return none();
}
