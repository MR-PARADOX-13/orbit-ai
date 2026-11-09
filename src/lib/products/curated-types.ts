/* Curated Product Recommendation Engine — types.
   Stable product specifications live separately from time-sensitive price/
   availability information. A price is never presented as current unless it
   carries an observedAt timestamp and veracity flag. Null price means
   "Price not verified" — never fabricated.
*/

import type { ProductSpec } from "@/lib/products/schema";

export type BudgetTier = "under-10k" | "under-15k" | "under-20k" | "under-30k" | "under-50k" | "above-50k";

export type Priority = "camera" | "gaming" | "battery" | "performance" | "value";

/** Time-sensitive price/availability — refreshed independently of specs. */
export interface PriceSnapshot {
  price: string | null;            // null when not stated — never invented
  veracity: "verified" | "unverified" | "unavailable";
  source: string | null;           // retailer URL or "curated"
  observedAt: string;              // ISO timestamp of the observation
  sourceType: "live" | "curated";  // live = verified via page-extract/price-check; curated = catalogue knowledge
}

/** Smartphone record: stable specs + time-sensitive price. */
export interface CuratedProduct {
  id: string;                      // stable slug, e.g. "redmi-13c-128gb-4gb"
  brand: string;
  model: string;
  category: "smartphone";
  budgetTier: BudgetTier;
  /** Stable specifications (slow-changing): display, RAM, camera, battery, processor. */
  specs: ProductSpec[];
  /** Priorities this product scores well on (used for priority filtering). */
  strengths: Priority[];
  /** Provenance of the curated data (manufacturer page, retailer listing, etc.). */
  curatedSource: string;
  /** Time-sensitive price — separate from specs, may go stale. */
  price: PriceSnapshot;
}

/** Engine input. */
export interface CuratedRecommendInput {
  /** User's natural-language request (used for priorities + budget hint). */
  message: string;
  /** Explicit budget tier when the user picked one ("under ₹10K", etc.). */
  budgetTier?: BudgetTier;
  /** Priorities the user named ("prioritize camera", "prefer battery life"). */
  priorities?: Priority[];
  /** User's saved profile (advisory context only). */
  prefs?: import("@/lib/prefs").ShoppingPrefs;
  /** When true, attempt live price verification for stale curated prices. */
  verifyLive?: boolean;
}

/** Engine output entry — ranked product with scoring explanation. */
export interface CuratedRecommendResult {
  product: CuratedProduct;
  score: number;
  maxScore: number;
  factors: { label: string; points: number; max: number; detail: string }[];
  missing: string[];
  /** Why this product matched (budget tier, priority strengths). */
  matchReason: string;
  /** Whether the price was freshly live-verified in this run. */
  priceLiveVerified: boolean;
}

/** Maximum age (ms) before a curated price is considered stale. */
export const CURATED_PRICE_STALE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/** Budget tier upper bounds in INR. */
export const BUDGET_TIER_MAX: Record<BudgetTier, number> = {
  "under-10k": 10_000,
  "under-15k": 15_000,
  "under-20k": 20_000,
  "under-30k": 30_000,
  "under-50k": 50_000,
  "above-50k": Infinity,
};

/** Map a budget tier to an INR upper bound. */
export function budgetTierMaxInr(tier: BudgetTier): number {
  return BUDGET_TIER_MAX[tier];
}

/** Map an INR amount to the tightest budget tier it fits in. */
export function amountToBudgetTier(amount: number): BudgetTier {
  const ordered: [BudgetTier, number][] = [
    ["under-10k", 10_000],
    ["under-15k", 15_000],
    ["under-20k", 20_000],
    ["under-30k", 30_000],
    ["under-50k", 50_000],
    ["above-50k", Infinity],
  ];
  for (const [tier, max] of ordered) {
    if (amount <= max) return tier;
  }
  return "above-50k";
}

/** Map a raw price string ("₹9,245") to its budget tier, if parseable. */
export function priceToBudgetTier(price: string | null): BudgetTier | null {
  if (!price) return null;
  const m = price.replace(/,/g, "").match(/(\d+(?:\.\d+)?)(\s*(?:k|lakh|l\b))?/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = m[2]?.toLowerCase().trim() ?? "";
  let inr = n;
  if (unit === "lakh" || unit === "l") inr *= 100_000;
  else if (unit === "k") inr *= 1_000;
  return amountToBudgetTier(inr);
}

/** Is a curated price snapshot stale enough to warrant live re-verification? */
export function isPriceStale(snapshot: PriceSnapshot): boolean {
  const observed = new Date(snapshot.observedAt).getTime();
  if (!Number.isFinite(observed)) return true;
  return Date.now() - observed > CURATED_PRICE_STALE_MS;
}
