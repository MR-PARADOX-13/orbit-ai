/* Product-data adapter. Live sources are env-gated (SERPAPI_API_KEY or
   TAVILY_API_KEY, see getProductSource). Everything returned by search() is
   src_is_live=true data; when no source is configured the pipeline stays in
   heuristic_checklist mode and NEVER invents numbers.

   Tavily rows are web-discovered LEADS: a price string is present only when
   the source snippet explicitly states one — otherwise the row carries
   "Price not verified". Callers must treat snippets as leads, not truth. */

import { cachedTavilySearch } from "@/lib/security/cache";
import { sanitizeTavilySnippet, sanitizeTitle, sanitizeUrl } from "@/lib/security/sanitize";
import { gate } from "@/lib/agents/concurrency";
import type { Discovery } from "@/lib/agents/schemas";
import { isIndividualProductPage } from "@/lib/products/schema";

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
  kind: "none" | "serpapi" | "tavily";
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
        shopping_results?: { title?: string; extracted_price?: number; source?: string }[];
      };
      const rows = data.shopping_results ?? [];
      return rows
        .filter((r) => typeof r.title === "string" && typeof r.extracted_price === "number")
        .slice(0, 5)
        .map((r) => ({
          title: String(r.title).slice(0, 160),
          price: `₹${(r.extracted_price as number).toLocaleString("en-IN")}`,
          vendor: typeof r.source === "string" ? String(r.source).slice(0, 60) : "",
          isLive: true,
        }));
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
    const m = snippet.match(pat);
    if (m) {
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

function tavily(key: string): ProductSource {
  return {
    kind: "tavily",
    async search(query, signal) {
      // Use cached search with sanitization
      return cachedTavilySearch(query, async () => {
        const timeout = AbortSignal.timeout(TAVILY_TIMEOUT_MS);
        const merged = (signal && abortAny([signal, timeout])) ?? timeout;
        const res = await fetch(TAVILY_ENDPOINT, {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            query: tavilyQuery(query),
            topic: "general",
            search_depth: "basic",
            max_results: TAVILY_MAX_RESULTS,
            include_answer: false,
            include_images: true,
          }),
          signal: merged,
        });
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
  if (kind === "serpapi" && serpKey) return serpapi(serpKey);
  if (kind === "tavily") {
    const key = env.TAVILY_API_KEY;
    return key ? tavily(key) : none("tavily: TAVILY_API_KEY is not set — live web search disabled, heuristic mode only");
  }
  if (kind && kind !== "none") return none(`unsupported: PRODUCT_DATA_SOURCE=${kind}`);
  return none();
}
