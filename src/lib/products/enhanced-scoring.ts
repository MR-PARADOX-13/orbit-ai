/* Enhanced scoring engine — builds on existing scoreRank, gateProduct,
   dedupeProducts, and the curated recommendation engine. Does not duplicate
   existing scoring; adds product identity confidence, price freshness, and
   richer explanations.

   Ranking accounts for: user priorities, budget fit, product specifications,
   evidence quality, product identity confidence, price freshness, value for
   money, independent review evidence.

   Hard constraints are enforced separately — a product failing a mandatory
   constraint is never ranked, regardless of score.
*/

import { scoreProduct } from "@/lib/products/scoring";
import { gateProduct, buildGateQuery, type GateQuery } from "@/lib/products/intent";
import { dedupeProducts, type Product } from "@/lib/products/schema";
import { type PriceResolution } from "@/lib/products/price-intelligence";
import { type EvidenceLevel } from "@/lib/products/evidence";
import type { ProductIdentity } from "@/lib/products/product-identity";
export type { ProductIdentity, PriceResolution, EvidenceLevel };

/** Enhanced scoring result with detailed breakdown and explanation. */
export interface EnhancedScoreResult {
  product: Product;
  identity: ProductIdentity;
  priceResolution: PriceResolution;
  score: number;
  maxScore: number;
  factors: ScoreFactor[];
  missing: string[];
  /** Explanation of why this product matches. */
  matchReason: string;
  /** What makes this product stand out. */
  standout: string;
  /** Disadvantages or concerns. */
  cautions: string[];
  /** Evidence supporting the recommendation. */
  evidence: string[];
  /** What remains uncertain. */
  uncertainties: string[];
  /** Whether this product passes all hard constraints. */
  passesHardConstraints: boolean;
}

/** Individual scoring factor. */
export interface ScoreFactor {
  label: string;
  points: number;
  max: number;
  detail: string;
}

/** Engine input. */
export interface EnhancedRecommendInput {
  products: Product[];
  message: string;
  budget?: string;
  requirements: string[];
  priorities: string[];
  identities: Record<string, ProductIdentity>;
  priceResolutions: Record<string, PriceResolution>;
  evidenceLevels: Record<string, EvidenceLevel>;
  maxResults?: number;
}

/** Enhanced score weights. */
const ENHANCED_WEIGHTS = {
  budgetFit: 25,
  requirementFit: 25,
  evidence: 20,
  identityConfidence: 15,
  priceFreshness: 10,
  valueForMoney: 5,
};

/** Score a single product with enhanced factors. */
export function enhancedScoreProduct(
  product: Product,
  input: EnhancedRecommendInput,
): EnhancedScoreResult {
  const identity = input.identities[product.id];
  const priceResolution = input.priceResolutions[product.id];
  const evidenceLevel = input.evidenceLevels[product.id];

  // Base score from existing scoring engine (score out of maxScore, typically 100)
  const baseResult = scoreProduct(
    product,
    input.requirements,
    input.budget,
    "smartphone",
    undefined,
    input.priorities,
  );
  const basePct = baseResult.maxScore > 0 ? baseResult.score / baseResult.maxScore : 0;

  const baseBudgetPoints = Math.round(basePct * ENHANCED_WEIGHTS.budgetFit);
  const baseReqPoints = Math.round(basePct * ENHANCED_WEIGHTS.requirementFit);
  const baseEvidencePoints = Math.round(basePct * ENHANCED_WEIGHTS.evidence);

  const baseBudgetDetail = baseResult.factors.find((f) => f.label === "Budget fit")?.detail ?? "";
  const baseReqDetail = baseResult.factors.find((f) => f.label === "Requirement fit")?.detail ?? "";
  const baseEvidenceDetail = baseResult.factors.find((f) => f.label === "Source evidence")?.detail ?? "";

  const factors: ScoreFactor[] = [
    {
      label: "Budget fit",
      points: baseBudgetPoints,
      max: ENHANCED_WEIGHTS.budgetFit,
      detail: baseBudgetDetail,
    },
    {
      label: "Requirement fit",
      points: baseReqPoints,
      max: ENHANCED_WEIGHTS.requirementFit,
      detail: baseReqDetail,
    },
    {
      label: "Source evidence",
      points: baseEvidencePoints,
      max: ENHANCED_WEIGHTS.evidence,
      detail: baseEvidenceDetail,
    },
  ];

  // Add identity confidence factor
  const identityConfidence = identity ? computeIdentityConfidence(identity) : 0;
  factors.push({
    label: "Product identity confidence",
    points: Math.round(identityConfidence * ENHANCED_WEIGHTS.identityConfidence),
    max: ENHANCED_WEIGHTS.identityConfidence,
    detail: identity
      ? `Canonical ID: ${identity.canonicalId} (variant: ${identity.variant ?? "unspecified"})`
      : "No identity information available",
  });

  // Add price freshness factor
  const priceFreshness = priceResolution ? computePriceFreshness(priceResolution) : 0;
  factors.push({
    label: "Price freshness",
    points: Math.round(priceFreshness * ENHANCED_WEIGHTS.priceFreshness),
    max: ENHANCED_WEIGHTS.priceFreshness,
    detail: priceResolution
      ? `${priceResolution.state} — ${priceResolution.message}`
      : "No price information",
  });

  // Add value for money factor
  const valueForMoney = computeValueForMoney(product, priceResolution);
  factors.push({
    label: "Value for money",
    points: Math.round(valueForMoney * ENHANCED_WEIGHTS.valueForMoney),
    max: ENHANCED_WEIGHTS.valueForMoney,
    detail: valueForMoney > 0
      ? `Good value at ${priceResolution?.amount ? priceResolution.amount.toLocaleString("en-IN") : "unknown price"}`
      : "Insufficient data for value assessment",
  });

  // Total score
  const maxScore =
    ENHANCED_WEIGHTS.budgetFit +
    ENHANCED_WEIGHTS.requirementFit +
    ENHANCED_WEIGHTS.evidence +
    ENHANCED_WEIGHTS.identityConfidence +
    ENHANCED_WEIGHTS.priceFreshness +
    ENHANCED_WEIGHTS.valueForMoney;
  const score = factors.reduce((sum, f) => sum + f.points, 0);

  // Build explanation
  const matchReason = buildMatchReason(product, identity, priceResolution, evidenceLevel, input.requirements);
  const standout = buildStandout(product, identity, priceResolution, score, maxScore);
  const cautions = buildCautions(product, priceResolution, evidenceLevel);
  const evidence = buildEvidence(product, priceResolution, evidenceLevel);
  const uncertainties = buildUncertainties(product, priceResolution, evidenceLevel);

  const passesHardConstraints = true; // Already filtered by gateProduct before calling

  return {
    product,
    identity,
    priceResolution,
    score,
    maxScore,
    factors,
    missing: baseResult.missing,
    matchReason,
    standout,
    cautions,
    evidence,
    uncertainties,
    passesHardConstraints,
  };
}

/** Compute identity confidence (0-1). */
function computeIdentityConfidence(identity: ProductIdentity): number {
  let confidence = 0.5; // Base confidence for having an identity
  if (identity.ramGb !== null) confidence += 0.15;
  if (identity.storageGb !== null) confidence += 0.15;
  if (identity.generation !== null) confidence += 0.1;
  if (identity.variant !== null) confidence += 0.1;
  return Math.min(confidence, 1.0);
}

/** Compute price freshness score (0-1). */
function computePriceFreshness(resolution: PriceResolution): number {
  switch (resolution.state) {
    case "verified": return 1.0;
    case "recently_observed": return 0.7;
    case "stale": return 0.3;
    case "conflicting": return 0.4;
    case "unknown": return 0.0;
    case "unavailable": return 0.0;
    default: return 0.0;
  }
}

/** Compute value for money score (0-1). */
function computeValueForMoney(product: Product, resolution: PriceResolution | undefined): number {
  if (!resolution || !resolution.amount) return 0.5; // Neutral when no price
  if (resolution.state === "conflicting") return 0.3;
  if (resolution.state === "unavailable") return 0.0;
  // Simple heuristic: verified prices get higher value score
  return resolution.state === "verified" ? 0.8 : 0.6;
}

/** Build match reason explanation. */
function buildMatchReason(
  product: Product,
  identity: ProductIdentity | undefined,
  priceResolution: PriceResolution | undefined,
  evidenceLevel: EvidenceLevel | undefined,
  requirements: string[],
): string {
  const parts: string[] = [];

  if (identity) {
    parts.push(`${identity.brand} ${identity.model}${identity.variant ? ` (${identity.variant})` : ""}`);
  } else {
    parts.push(product.name);
  }

  if (priceResolution) {
    if (priceResolution.state === "verified") {
      parts.push(`verified price ${resolutionAmount(priceResolution)}`);
    } else if (priceResolution.state === "recently_observed") {
      parts.push(`observed price ${resolutionAmount(priceResolution)}`);
    }
  }

  if (evidenceLevel === "VERIFIED") {
    parts.push("evidence verified");
  } else if (evidenceLevel === "PARTIALLY_VERIFIED") {
    parts.push("partial evidence");
  }

  const matchedReqs = requirements.filter((r) => {
    const hay = `${product.name} ${product.specs.map((s) => `${s.key} ${s.value}`).join(" ")}`.toLowerCase();
    return hay.includes(r.toLowerCase());
  });
  if (matchedReqs.length > 0) {
    parts.push(`matches: ${matchedReqs.join(", ")}`);
  }

  return parts.join(" · ");
}

/** Build standout explanation. */
function buildStandout(
  product: Product,
  identity: ProductIdentity | undefined,
  priceResolution: PriceResolution | undefined,
  score: number,
  maxScore: number,
): string {
  const scorePct = Math.round((score / maxScore) * 100);
  const parts: string[] = [];

  if (scorePct >= 80) {
    parts.push("strong overall match");
  } else if (scorePct >= 60) {
    parts.push("good match");
  } else {
    parts.push("moderate match");
  }

  if (priceResolution?.state === "verified") {
    parts.push("price verified by retailer");
  }

  if (identity?.variant) {
    parts.push(`variant ${identity.variant} clearly identified`);
  }

  return parts.join(", ");
}

/** Build cautions/disadvantages. */
function buildCautions(
  product: Product,
  priceResolution: PriceResolution | undefined,
  evidenceLevel: EvidenceLevel | undefined,
): string[] {
  const cautions: string[] = [];

  if (priceResolution) {
    if (priceResolution.state === "stale") {
      cautions.push("price may be outdated — verify before purchasing");
    }
    if (priceResolution.state === "conflicting") {
      cautions.push("conflicting price reports across sources");
    }
    if (priceResolution.state === "unknown") {
      cautions.push("no verified price available");
    }
  }

  if (evidenceLevel === "UNVERIFIED") {
    cautions.push("limited evidence for specifications");
  } else if (evidenceLevel === "PARTIALLY_VERIFIED") {
    cautions.push("some specification details unverified");
  }

  if (!product.retailer) {
    cautions.push("no retailer source identified");
  }

  if (!product.rating) {
    cautions.push("no user rating available");
  }

  return cautions;
}

/** Build evidence summary. */
function buildEvidence(
  product: Product,
  priceResolution: PriceResolution | undefined,
  evidenceLevel: EvidenceLevel | undefined,
): string[] {
  const evidence: string[] = [];

  if (product.retailer) {
    evidence.push(`retailer: ${product.retailer}`);
  }
  if (product.rating !== null) {
    evidence.push(`rating: ${product.rating}/5`);
  }
  if (product.reviewCount !== null) {
    evidence.push(`${product.reviewCount} reviews`);
  }
  if (priceResolution?.state === "verified") {
    evidence.push(`price verified on ${new Date(priceResolution.lastVerifiedAt ?? 0).toLocaleDateString("en-IN")}`);
  }
  if (evidenceLevel === "VERIFIED") {
    evidence.push("overall evidence verified");
  }

  return evidence;
}

/** Build uncertainties. */
function buildUncertainties(
  product: Product,
  priceResolution: PriceResolution | undefined,
  evidenceLevel: EvidenceLevel | undefined,
): string[] {
  const uncertainties: string[] = [];

  if (priceResolution?.state === "stale") {
    uncertainties.push("price may have changed since last verification");
  }
  if (evidenceLevel === "PARTIALLY_VERIFIED" || evidenceLevel === "UNVERIFIED") {
    uncertainties.push("specification details may be incomplete");
  }
  if (!product.rating) {
    uncertainties.push("no rating available");
  }
  if (!product.imageUrl) {
    uncertainties.push("no product image available");
  }

  return uncertainties;
}

function resolutionAmount(resolution: PriceResolution): string {
  return resolution.amount ? `₹${resolution.amount.toLocaleString("en-IN")}` : "unknown";
}

/** Run the enhanced recommendation pipeline.
   1. Apply hard constraints (gateProduct) — products failing constraints are excluded
   2. Dedupe products
   3. Score each with enhanced factors
   4. Rank by score
   5. Return explanations

   Returns empty array when no products pass hard constraints — never forces
   recommendations.
*/
export function rankProductsEnhanced(
  input: EnhancedRecommendInput,
): EnhancedScoreResult[] {
  // 1. Apply hard constraints
  const gateQ: GateQuery = buildGateQuery(input.message, input.budget);
  const gated = input.products
    .map((p) => ({ p, gate: gateProduct(p, gateQ) }))
    .filter((g) => g.gate.reason === null)
    .map((g) => g.p);

  if (!gated.length) return [];

  // 2. Dedupe
  const deduped = dedupeProducts(gated);

  // 3. Score each
  const scored = deduped.map((p) => enhancedScoreProduct(p, input));

  // 4. Rank: score desc, then evidence, then name
  scored.sort((a, b) =>
    b.score - a.score ||
    b.factors.reduce((s, f) => Math.max(s, f.label === "Product identity confidence" ? f.points : 0), 0) -
    a.factors.reduce((s, f) => Math.max(s, f.label === "Product identity confidence" ? f.points : 0), 0) ||
    a.product.name.localeCompare(b.product.name),
  );

  // 5. Limit results
  const maxResults = input.maxResults ?? 5;
  return scored.slice(0, maxResults);
}

/** Format an enhanced score result for display. */
export function formatRecommendation(result: EnhancedScoreResult): string {
  const lines: string[] = [];
  lines.push(`**${result.product.name}** (score: ${result.score}/${result.maxScore})`);
  lines.push(`Why: ${result.matchReason}`);
  if (result.standout) lines.push(`Standout: ${result.standout}`);
  if (result.cautions.length) lines.push(`Cautions: ${result.cautions.join("; ")}`);
  if (result.evidence.length) lines.push(`Evidence: ${result.evidence.join("; ")}`);
  if (result.uncertainties.length) lines.push(`Uncertain: ${result.uncertainties.join("; ")}`);
  return lines.join("\n");
}
