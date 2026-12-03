/* Price intelligence — price state model and verification.
   Represents price states separately:
   - VERIFIED: confirmed by retailer/manufacturer page within cache TTL
   - RECENTLY_OBSERVED: seen recently but not independently verified
   - STALE: previously supported, older than cache TTL
   - UNKNOWN: no price information available
   - CONFLICTING: sources disagree on price
   - UNAVAILABLE: product not available for purchase

   Every price observation preserves: amount, currency, source, product
   variant, observation timestamp, verification status.
   Never invents prices. Never converts search snippets into verified
   retailer prices.
*/

import type { ProductSpec } from "@/lib/products/schema";
import { fetchProductData } from "@/lib/products/page-extract";
import { setCachedPrice, getCachedPrice, invalidatePrice, type PricePoint } from "@/lib/products/price-cache";
import { type PriceSnapshot } from "@/lib/products/curated-types";
import { classifySource, type SourceTier } from "@/lib/products/product-identity";

/** Price state — how much we trust a price observation. */
export type PriceState =
  | "verified"
  | "recently_observed"
  | "stale"
  | "unknown"
  | "conflicting"
  | "unavailable";

/** A single price observation with full provenance. */
export interface PriceObservation {
  amount: number;              // numeric value in INR
  currency: string;            // "INR"
  source: string;              // retailer/manufacturer URL
  sourceTier: SourceTier;      // trust level of the source
  productVariant: string | null; // e.g. "128GB 4GB"
  observedAt: string;          // ISO timestamp
  verified: boolean;           // independently confirmed on retailer page
}

/** Resolved price state for a product variant. */
export interface PriceResolution {
  variant: string | null;
  state: PriceState;
  amount: number | null;           // null when unknown/unavailable
  currency: string | null;
  source: string | null;
  observations: PriceObservation[];
  lastVerifiedAt: string | null;
  cacheExpiryAt: string | null;
  message: string;                 // user-facing explanation
}

/** Price cache TTL — 30 minutes for verified prices. */
export const PRICE_CACHE_TTL_MS = 30 * 60 * 1000;

/** Price is considered recently observed if seen within this window. */
export const RECENTLY_OBSERVED_MS = 24 * 60 * 60 * 1000; // 24 hours

/** Parse an INR price string to a number. */
export function parsePriceInr(price: string | null): number | null {
  if (!price) return null;
  const m = price.replace(/,/g, "").match(/(\d+(?:\.\d+)?)(\s*(?:k|lakh|l\b))?/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = m[2]?.toLowerCase().trim() ?? "";
  if (unit === "lakh" || unit === "l") return n * 100_000;
  if (unit === "k") return n * 1_000;
  return n;
}

/** Format a price number as INR string. */
export function formatPriceInr(amount: number | null): string | null {
  if (amount === null) return null;
  return `₹${amount.toLocaleString("en-IN")}`;
}

/** Extract variant from product specs (RAM + storage). */
export function extractVariantFromSpecs(specs: ProductSpec[]): string | null {
  const ram = specs.find((s) => s.key.toLowerCase() === "ram")?.value;
  const storage = specs.find((s) => s.key.toLowerCase() === "storage")?.value;
  if (!ram && !storage) return null;
  return `${storage ?? ""} ${ram ?? ""}`.trim() || null;
}

/** Resolve price state from a list of observations.
   - VERIFIED: ≥1 verified observation from manufacturer/retailer within TTL
   - RECENTLY_OBSERVED: observation within 24h but not independently verified
   - STALE: last observation older than cache TTL
   - CONFLICTING: ≥2 verified observations with different amounts
   - UNKNOWN: no observations
   - UNAVAILABLE: source explicitly states unavailable
*/
export function resolvePriceState(
  variant: string | null,
  observations: PriceObservation[],
): PriceResolution {
  const now = Date.now();
  const verifiedObs = observations.filter((o) => o.verified);
  const unverifiedObs = observations.filter((o) => !o.verified);
  const allObs = [...observations];

  // Check for conflicting verified prices
  const verifiedAmounts = [...new Set(verifiedObs.map((o) => o.amount))];
  const hasConflict = verifiedAmounts.length > 1;

  // Most recent observation
  const latest = allObs.length
    ? allObs.reduce((latest, o) =>
        new Date(o.observedAt).getTime() > new Date(latest.observedAt).getTime()
          ? o
          : latest,
      )
    : null;

  // Check cache expiry
  const cacheExpiry = latest
    ? new Date(new Date(latest.observedAt).getTime() + PRICE_CACHE_TTL_MS).toISOString()
    : null;

  const isStale = latest ? new Date(latest.observedAt).getTime() + PRICE_CACHE_TTL_MS < now : true;
  const isRecent = latest ? new Date(latest.observedAt).getTime() + RECENTLY_OBSERVED_MS >= now : false;

  let state: PriceState;
  let amount: number | null = null;
  let currency: string | null = null;
  let source: string | null = null;
  let lastVerifiedAt: string | null = null;
  let message: string;

  if (hasConflict) {
    state = "conflicting";
    amount = verifiedObs[0]?.amount ?? null;
    currency = verifiedObs[0]?.currency ?? null;
    source = verifiedObs[0]?.source ?? null;
    lastVerifiedAt = verifiedObs[0]?.observedAt ?? null;
    message = `Sources disagree on price (₹${verifiedAmounts.join(" vs ₹")}). Verify before buying.`;
  } else if (verifiedObs.length > 0 && !isStale) {
    state = "verified";
    amount = verifiedObs[0].amount;
    currency = verifiedObs[0].currency;
    source = verifiedObs[0].source;
    lastVerifiedAt = verifiedObs[0].observedAt;
    message = `Price verified by ${source ? new URL(source).hostname : "source"}.`;
  } else if (verifiedObs.length > 0 && isStale) {
    state = "stale";
    amount = verifiedObs[0].amount;
    currency = verifiedObs[0].currency;
    source = verifiedObs[0].source;
    lastVerifiedAt = verifiedObs[0].observedAt;
    message = `Price last verified on ${new Date(lastVerifiedAt).toLocaleDateString("en-IN")} — may have changed.`;
  } else if (unverifiedObs.length > 0 && isRecent) {
    state = "recently_observed";
    amount = unverifiedObs[0].amount;
    currency = unverifiedObs[0].currency;
    source = unverifiedObs[0].source;
    message = `Price observed from ${source ? new URL(source).hostname : "source"} — not independently verified.`;
  } else if (unverifiedObs.length > 0 && isStale) {
    state = "stale";
    amount = unverifiedObs[0].amount;
    currency = unverifiedObs[0].currency;
    source = unverifiedObs[0].source;
    lastVerifiedAt = unverifiedObs[0].observedAt;
    message = `Price last seen on ${new Date(unverifiedObs[0].observedAt).toLocaleDateString("en-IN")} — may have changed.`;
  } else {
    state = "unknown";
    amount = null;
    currency = null;
    source = null;
    message = "Price not verified";
  }

  return {
    variant,
    state,
    amount,
    currency,
    source,
    observations: allObs,
    lastVerifiedAt,
    cacheExpiryAt: cacheExpiry,
    message,
  };
}

/** Fetch and verify a price from a product page URL.
   Returns a PriceObservation if the page states a price, or null if
   unavailable/unparseable. Never fabricates.
*/
export async function verifyPriceFromPage(
  productUrl: string,
  variant: string | null,
  signal?: AbortSignal,
): Promise<PriceObservation | null> {
  try {
    const extracted = await fetchProductData(productUrl, signal);
    if (!extracted || !extracted.price) return null;

    const amount = parsePriceInr(extracted.price);
    if (!amount) return null;

    return {
      amount,
      currency: extracted.currency ?? "INR",
      source: productUrl,
      sourceTier: classifySource(productUrl),
      productVariant: variant,
      observedAt: new Date().toISOString(),
      verified: true,
    };
  } catch {
    return null;
  }
}

/** Check the price cache for a variant. Returns cached PricePoint if fresh. */
export function getCachedPricePoint(variant: string | null): PricePoint | undefined {
  if (!variant) return undefined;
  return getCachedPrice(variant);
}

/** Store a verified price observation in the cache. */
export function setCachedPricePoint(
  variant: string | null,
  price: string | null,
  sourceUrl: string | null,
  veracity: "verified" | "unverified" | "unavailable",
): void {
  if (!variant) return;
  setCachedPrice(variant, {
    price,
    veracity,
    sourceUrl: sourceUrl ?? null,
    observedAt: new Date().toISOString(),
  });
}

/** Invalidate cached price for a variant (forces refresh on next lookup). */
export function invalidateCachedPrice(variant: string | null): void {
  if (!variant) return;
  invalidatePrice(variant);
}

/** Convert a PriceSnapshot (from curated-types) to PriceObservation. */
export function snapshotToObservation(
  snapshot: PriceSnapshot,
  variant: string | null,
): PriceObservation | null {
  if (!snapshot.price) return null;
  const amount = parsePriceInr(snapshot.price);
  if (!amount) return null;
  return {
    amount,
    currency: "INR",
    source: snapshot.source ?? "curated",
    sourceTier: classifySource(snapshot.source ?? null),
    productVariant: variant,
    observedAt: snapshot.observedAt,
    verified: snapshot.veracity === "verified",
  };
}
