/* Extract verified product data from a retailer/manufacturer product page.
   Reads only structured data the SOURCE PAGE declares: JSON-LD Product/Offer,
   og:image, and price/currency meta tags. Never scrapes beyond what the page
   declares; never bypasses anti-bot, paywalls, or access controls.
   Server-side only. */

import { extractFromHtml } from "@/lib/products/extract-image";
import { safeUrl } from "@/lib/products/schema";
import { TtlCache } from "@/lib/security/cache";

/** Cache for fetched product pages: 10 minutes. Prices change, so never cache
   product pages indefinitely. */
export const productPageCache = new TtlCache<ExtractedProduct>(10 * 60 * 1000);

export interface ExtractedProduct {
  name: string | null;
  price: string | null;
  currency: string | null;
  imageUrl: string | null;
  brand: string | null;
  availability: string | null;
  rating: number | null;
  reviewCount: number | null;
  specs: { key: string; value: string }[];
  sourceUrl: string | null;
}

const JSON_LD_TYPE_RE = /product|offer/i;

const SKIP_KEYS = new Set([
  "@context",
  "@type",
  "@id",
  "url",
  "image",
  "name",
  "price",
  "pricecurrency",
  "brand",
  "description",
  "availability",
  "aggregaterating",
  "review",
  "offers",
]);

function parseJsonLd(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const scriptRe = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([^<]*?)<\/script>/gi;
  for (const m of html.matchAll(scriptRe)) {
    try {
      const o: unknown = JSON.parse(m[1]);
      const nodes: unknown[] = Array.isArray(o) ? o : [o];
      for (const n of nodes) {
        const rec = collectProductLike(n);
        if (rec) out.push(rec);
        const graph = (n as Record<string, unknown> | null)?.["@graph"];
        if (Array.isArray(graph)) {
          for (const g of graph) {
            const gr = collectProductLike(g);
            if (gr) out.push(gr);
          }
        }
      }
    } catch {
      // malformed JSON-LD ignored
    }
  }
  return out;
}

function collectProductLike(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== "object") return null;
  const rec = node as Record<string, unknown>;
  const t = rec["@type"];
  const types: string[] = Array.isArray(t)
    ? t.filter((x): x is string => typeof x === "string")
    : typeof t === "string"
      ? [t]
      : [];
  if (!types.some((ty) => JSON_LD_TYPE_RE.test(ty))) return null;
  return rec;
}

function numFromPrice(v: unknown): string | null {
  if (typeof v === "number") return String(v);
  if (typeof v === "string") {
    const m = v.match(/[\d][\d,]*(?:\.\d{1,2})?/);
    return m ? m[0] : null;
  }
  return null;
}

function currencyFrom(v: unknown): string | null {
  if (typeof v === "string" && v.trim()) return v.trim().toUpperCase();
  return null;
}

function availabilityFrom(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.toLowerCase();
  if (/instock|in_stock|in stock|available/i.test(s)) return "in stock";
  if (/outofstock|out_of_stock|out of stock|unavailable/i.test(s)) return "out of stock";
  return null;
}

function ratingFrom(v: unknown): number | null {
  if (typeof v === "number") return v >= 1 && v <= 5 ? v : null;
  if (typeof v === "string") {
    const n = Number(v);
    return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
  }
  return null;
}

function reviewCountFrom(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v === "string") {
    const n = Number(v.replace(/,/g, ""));
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  return null;
}

function brandFrom(v: unknown): string | null {
  if (typeof v === "string") return v.trim() || null;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.name === "string") return o.name.trim() || null;
  }
  return null;
}

function specsFrom(rec: Record<string, unknown>): { key: string; value: string }[] {
  const specs: { key: string; value: string }[] = [];
  for (const [k, v] of Object.entries(rec)) {
    if (SKIP_KEYS.has(k.toLowerCase())) continue;
    if (typeof v !== "string" && typeof v !== "number") continue;
    const key = k.trim();
    const val = typeof v === "string" ? v.trim() : String(v);
    if (!key || !val) continue;
    if (specs.some((s) => s.key === key)) continue;
    specs.push({ key, value: val });
  }
  return specs.slice(0, 8);
}

function offerPrice(rec: Record<string, unknown>): string | null {
  const offers = rec.offers;
  if (!offers || typeof offers !== "object" || Array.isArray(offers)) return null;
  const o = offers as Record<string, unknown>;
  return numFromPrice(o.price ?? o.priceSpecification);
}

function offerCurrency(rec: Record<string, unknown>): string | null {
  const offers = rec.offers;
  if (!offers || typeof offers !== "object" || Array.isArray(offers)) return null;
  const o = offers as Record<string, unknown>;
  return currencyFrom(o.priceCurrency);
}

function offerAvailability(rec: Record<string, unknown>): string | null {
  const offers = rec.offers;
  if (!offers || typeof offers !== "object" || Array.isArray(offers)) return null;
  const o = offers as Record<string, unknown>;
  return availabilityFrom(o.availability);
}

function aggregateRating(rec: Record<string, unknown>): { rating: number | null; reviewCount: number | null } {
  const agg = rec.aggregateRating;
  if (!agg || typeof agg !== "object" || Array.isArray(agg)) return { rating: null, reviewCount: null };
  const a = agg as Record<string, unknown>;
  return {
    rating: ratingFrom(a.ratingValue),
    reviewCount: reviewCountFrom(a.reviewCount),
  };
}

export function extractProductFromHtml(html: string, pageUrl: string): ExtractedProduct {
  const jsonLd = parseJsonLd(html);

  let best: ExtractedProduct | null = null;

  for (const rec of jsonLd) {
    const candidate: ExtractedProduct = {
      name: typeof rec.name === "string" ? rec.name.trim() || null : null,
      price: numFromPrice(rec.price) ?? offerPrice(rec),
      currency: currencyFrom(rec.priceCurrency) ?? offerCurrency(rec),
      imageUrl: null,
      brand: brandFrom(rec.brand),
      availability: availabilityFrom(rec.availability) ?? offerAvailability(rec),
      rating: null,
      reviewCount: null,
      specs: specsFrom(rec),
      sourceUrl: safeUrl(typeof rec.url === "string" ? rec.url : null) ?? safeUrl(pageUrl),
    };
    const { rating, reviewCount } = aggregateRating(rec);
    candidate.rating = rating;
    candidate.reviewCount = reviewCount;

    if (
      !best ||
      (candidate.price && !best.price) ||
      (candidate.name && !best.name)
    ) {
      best = candidate;
    }
  }

  // Image: JSON-LD image first, then og:image / twitter:image.
  let imageUrl: string | null = null;
  for (const rec of jsonLd) {
    const img = rec.image;
    if (typeof img === "string") {
      imageUrl = safeUrl(img);
      if (imageUrl) break;
    } else if (Array.isArray(img) && img.length) {
      imageUrl = safeUrl(String(img[0]));
      if (imageUrl) break;
    } else if (img && typeof img === "object") {
      const u = (img as Record<string, unknown>).url;
      if (typeof u === "string") {
        imageUrl = safeUrl(u);
        if (imageUrl) break;
      }
    }
  }
  if (!imageUrl) {
    const og = extractFromHtml(html, pageUrl);
    if (og) imageUrl = safeUrl(og.url);
  }

  if (best) best.imageUrl = imageUrl;
  else
    best = {
      name: null,
      price: null,
      currency: null,
      imageUrl,
      brand: null,
      availability: null,
      rating: null,
      reviewCount: null,
      specs: [],
      sourceUrl: safeUrl(pageUrl),
    };

  return best;
}

function pageCacheKey(url: string): string {
  return `product-page:${url}`;
}

/** Fetch a product page and extract verified product data.
   Bounded: 6s timeout, 300KB body cap, http/https only, no header spoofing,
   follows redirects. Returns undefined on any failure (network, anti-bot,
   non-HTML, parse error) so the caller keeps the honest lead data. */
export async function fetchProductData(
  productUrl: string,
  signal?: AbortSignal,
): Promise<ExtractedProduct | undefined> {
  const key = pageCacheKey(productUrl);
  const cached = productPageCache.get(key);
  if (cached) return cached;

  const timeout = AbortSignal.timeout(6000);
  const merged = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await fetch(productUrl, { signal: merged, redirect: "follow" });
  } catch {
    return undefined;
  }
  if (!res.ok) return undefined;
  const ct = res.headers.get("content-type") ?? "";
  if (!ct.includes("text/html") && !ct.includes("application/xhtml+xml")) return undefined;
  let html: string;
  try {
    html = (await res.text()).slice(0, 300_000);
  } catch {
    return undefined;
  }
  let result: ExtractedProduct | undefined;
  try {
    result = extractProductFromHtml(html, res.url || productUrl);
  } catch {
    return undefined;
  }
  if (result) productPageCache.set(key, result);
  return result;
}
