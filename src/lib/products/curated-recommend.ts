/* Curated Product Recommendation Engine.
   Filters the curated smartphone catalogue by budget tier and priorities,
   scores with the existing scoring engine, optionally re-verifies stale
   prices via page-extract (live), and returns ranked results with
   explainable factors. Pure orchestration over existing functions — no
   new model calls, no new paid APIs.
*/

import { scoreProduct, type ScoreResult } from "@/lib/products/scoring";
import { gateProduct, buildGateQuery, prioritiesIn, type GateQuery } from "@/lib/products/intent";
import { type Product } from "@/lib/products/schema";
import { fetchProductData } from "@/lib/products/page-extract";
import { SMARTPHONE_CATALOGUE, findCuratedProduct } from "@/lib/products/catalogue";
import {
  CuratedProduct,
  CuratedRecommendInput,
  CuratedRecommendResult,
  PriceSnapshot,
  amountToBudgetTier,
  isPriceStale,
  type BudgetTier,
  type Priority,
} from "@/lib/products/curated-types";

const FIELD_VERACITY_MAP: Record<PriceSnapshot["veracity"], Product["priceVeracity"]> = {
  verified: "verified",
  unverified: "unverified",
  unavailable: "unavailable",
};

const STOPWORDS = new Set([
  "under","over","above","below","phone","mobile","smartphone","india","buy","new","old","best","top",
  "for","with","and","the","a","an","in","on","at","to","of","rs","inr","rupee","rupees","k","lakh",
  "price","budget","amazon","flipkart","online","official","site","hd","more","specs","specification",
]);

/** Convert a CuratedProduct into a Product-shaped row for the scoring engine.
   The score engine needs a Product, but we keep the CuratedProduct as the
   source of truth and map results back by id afterward. */
function curatedToScoreProduct(p: CuratedProduct): Product {
  const url = p.price.source && /^https?:\/\//i.test(p.price.source) ? p.price.source : null;
  return {
    id: p.id,
    sourceId: "curated",
    name: `${p.brand} ${p.model}`,
    brand: p.brand,
    price: p.price.price ?? null,
    currency: "INR",
    originalPrice: null,
    priceVeracity: FIELD_VERACITY_MAP[p.price.veracity],
    productUrl: url,
    sourceUrl: url,
    imageUrl: null,
    specs: p.specs,
    rating: null,
    reviewCount: null,
    availability: null,
    availabilityVeracity: "unavailable",
    retailer: p.price.source ?? null,
    retrievedAt: p.price.observedAt,
    lastVerifiedAt: p.price.observedAt,
  };
}

/** Parse a budget tier from the user message, prefs hint, or explicit input. */
function resolveBudgetTier(input: CuratedRecommendInput): BudgetTier | null {
  if (input.budgetTier) return input.budgetTier;
  const budgetHint = input.prefs?.budget ?? undefined;
  const messageBudget = buildGateQuery(input.message, budgetHint).budget;
  if (messageBudget !== null) return amountToBudgetTier(messageBudget);
  if (input.prefs?.budget) {
    const parsed = buildGateQuery("", input.prefs.budget).budget;
    if (parsed !== null) return amountToBudgetTier(parsed);
  }
  return null;
}

/** Parse priorities from the message if not explicitly provided. */
function resolvePriorities(input: CuratedRecommendInput): Priority[] {
  if (input.priorities?.length) return input.priorities;
  const raw = prioritiesIn(input.message);
  const priorityMap: Record<string, Priority> = {
    camera: "camera",
    photography: "camera",
    photos: "camera",
    gaming: "gaming",
    game: "gaming",
    battery: "battery",
    endurance: "battery",
    charging: "battery",
    performance: "performance",
    speed: "performance",
    processor: "performance",
    value: "value",
    budget: "value",
    "value-for-money": "value",
  };
  const out: Priority[] = [];
  for (const r of raw) {
    const mapped = priorityMap[r.toLowerCase()];
    if (mapped && !out.includes(mapped)) out.push(mapped);
  }
  return out.slice(0, 4);
}

/** Score a single curated product against the input criteria. */
function scoreCuratedProduct(
  p: CuratedProduct,
  input: CuratedRecommendInput,
  requirements: string[],
  priorities: string[],
): { product: CuratedProduct; score: number; maxScore: number; factors: ScoreResult["factors"]; missing: string[] } {
  const scoreProductRow = curatedToScoreProduct(p);
  // scoreProduct expects a budget string; when we already filtered by tier,
  // pass undefined — budget fit is implied by the tier filter.
  const result = scoreProduct(scoreProductRow, requirements, undefined, "smartphone", undefined, priorities);
  return {
    product: p,
    score: result.score,
    maxScore: result.maxScore,
    factors: result.factors,
    missing: result.missing,
  };
}

/** Build a match reason explaining why this product fits. */
function buildMatchReason(
  p: CuratedProduct,
  tier: BudgetTier | null,
  priorities: Priority[],
): string {
  const parts: string[] = [];
  if (tier) {
    const tierLabel = tier === "above-50k" ? "above ₹50,000" : tier.replace("under-", "under ₹");
    parts.push(`fits ${tierLabel} tier (curated price ${p.price.price ?? "not stated"})`);
  }
  const matchedStrengths = p.strengths.filter((s) => priorities.includes(s));
  if (matchedStrengths.length) {
    parts.push(`strong on ${matchedStrengths.join(", ")}`);
  }
  if (p.price.sourceType === "live") parts.push("live-verified price");
  else if (isPriceStale(p.price)) parts.push("curated price — may be stale");
  return parts.length ? parts.join(" · ") : "catalogue match";
}

/** Attempt live price verification for a stale curated price via page-extract.
   Returns an updated PriceSnapshot if verification succeeded, otherwise the
   original snapshot with an unverified flag. */
async function refreshPriceLive(
  p: CuratedProduct,
  verifyLive: boolean,
): Promise<PriceSnapshot> {
  if (!verifyLive) return p.price;
  if (!isPriceStale(p.price)) return p.price;
  const url = p.price.source && /^https?:\/\//i.test(p.price.source) ? p.price.source : null;
  if (!url) return { ...p.price, veracity: "unverified" };
  try {
    const extracted = await fetchProductData(url);
    if (!extracted) return { ...p.price, veracity: "unverified" };
    const priceStr = extracted.price ? `₹${extracted.price}` : null;
    return {
      price: priceStr ?? null,
      veracity: priceStr ? "verified" : "unavailable",
      source: extracted.sourceUrl ?? url,
      observedAt: new Date().toISOString(),
      sourceType: "live",
    };
  } catch {
    return { ...p.price, veracity: "unverified" };
  }
}

export interface CuratedEngineOptions {
  /** When true, attempt live price verification for stale prices. Default false. */
  verifyLive?: boolean;
}

/** Run the curated recommendation engine. Returns ranked results or an empty
   array when no products match the criteria (never fabricates matches). */
export async function recommendCurated(
  input: CuratedRecommendInput,
  options: CuratedEngineOptions = {},
): Promise<CuratedRecommendResult[]> {
  const tier = resolveBudgetTier(input);
  const priorities = resolvePriorities(input);
  const verifyLive = options.verifyLive ?? false;

  // Build hard-constraint gate query from the user's message + prefs budget.
  const gateQ: GateQuery = buildGateQuery(input.message, input.prefs?.budget ?? undefined);

  // Derive requirement keywords from the message (content words >3 chars).
  const requirements = input.message
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3)
    .filter((w) => !STOPWORDS.has(w));

  // 1. Filter catalogue to the budget tier (when specified).
  let candidates: CuratedProduct[] = tier
    ? SMARTPHONE_CATALOGUE.filter((p) => p.budgetTier === tier)
    : [...SMARTPHONE_CATALOGUE];

  // 2. Filter by priorities (when specified): keep products strong in any
  //    requested priority. If no tier and no priorities, return full catalogue.
  if (priorities.length && !tier) {
    candidates = candidates.filter((p) => p.strengths.some((s) => priorities.includes(s)));
  }

  // 3. Apply hard gates (model match, exclusions, strict budget) — never rank
  //    a product that violates a mandatory constraint.
  const gated: CuratedProduct[] = candidates
    .map((p) => ({ p, gate: gateProduct(curatedToScoreProduct(p), gateQ) }))
    .filter((g) => g.gate.reason === null)
    .map((g) => g.p);

  if (!gated.length) return [];

  // 4. Dedupe by stable id (protects against duplicate catalogue entries).
  const seenIds = new Set<string>();
  const deduped: CuratedProduct[] = [];
  for (const p of gated) {
    if (seenIds.has(p.id)) continue;
    seenIds.add(p.id);
    deduped.push(p);
  }

  // 5. Score each candidate.
  const scored = deduped.map((p) => scoreCuratedProduct(p, input, requirements, priorities));

  // 6. Rank: score desc, then evidence, then name (deterministic).
  scored.sort((a, b) =>
    b.score - a.score ||
    b.factors.reduce((s, f) => Math.max(s, f.label === "Source evidence" ? f.points : 0), 0) -
    a.factors.reduce((s, f) => Math.max(s, f.label === "Source evidence" ? f.points : 0), 0) ||
    (a.product.brand + " " + a.product.model).localeCompare(b.product.brand + " " + b.product.model),
  );

  // 7. Live price verification for stale prices (bounded, best-effort).
  const results: CuratedRecommendResult[] = [];
  for (const s of scored) {
    const refreshed = await refreshPriceLive(s.product, verifyLive);
    const priceLiveVerified = refreshed.sourceType === "live";
    const finalProduct: CuratedProduct = { ...s.product, price: refreshed };
    const matchReason = buildMatchReason(finalProduct, tier, priorities);
    results.push({
      product: finalProduct,
      score: s.score,
      maxScore: s.maxScore,
      factors: s.factors,
      missing: s.missing,
      matchReason,
      priceLiveVerified,
    });
  }

  return results;
}

/** Get a single curated product by ID with optional live price refresh. */
export async function getCuratedProduct(
  id: string,
  options: CuratedEngineOptions = {},
): Promise<CuratedProduct | undefined> {
  const p = findCuratedProduct(id);
  if (!p) return undefined;
  const refreshed = await refreshPriceLive(p, options.verifyLive ?? false);
  return { ...p, price: refreshed };
}

/** All available budget tiers with their INR upper bounds. */
export const ALL_BUDGET_TIERS: { tier: BudgetTier; maxInr: number; label: string }[] = [
  { tier: "under-10k", maxInr: 10_000, label: "Under ₹10,000" },
  { tier: "under-15k", maxInr: 15_000, label: "Under ₹15,000" },
  { tier: "under-20k", maxInr: 20_000, label: "Under ₹20,000" },
  { tier: "under-30k", maxInr: 30_000, label: "Under ₹30,000" },
  { tier: "under-50k", maxInr: 50_000, label: "Under ₹50,000" },
  { tier: "above-50k", maxInr: Infinity, label: "Above ₹50,000" },
];

/** All available priorities with labels. */
export const ALL_PRIORITIES: { id: Priority; label: string }[] = [
  { id: "camera", label: "Camera" },
  { id: "gaming", label: "Gaming" },
  { id: "battery", label: "Battery" },
  { id: "performance", label: "Performance" },
  { id: "value", label: "Value for money" },
];
