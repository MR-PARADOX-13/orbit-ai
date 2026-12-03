/* Explainable value-for-money scoring. Pure functions, no model calls.
   Evidence rule: only source-verified fields may contribute evidence weight —
   a field that is unavailable or unverified contributes 0 evidence and is
   reported as missing in the explanation. Price, value and recommendation
   stay separate: the cheapest item never wins by being cheap alone. */

import type { Product } from "@/lib/products/schema";

export interface ScoreWeights {
  /** How strongly verified price presence + budget fit counts. */
  budgetFit: number;
  /** Match against the user's stated requirements (keyword chips). */
  requirementFit: number;
  /** Confidence that matters — verified brand/retailer/rating evidence. */
  evidence: number;
}

export interface ScoreFactor {
  label: string;
  points: number;
  max: number;
  detail: string;
}

export interface ScoreResult {
  score: number;
  maxScore: number;
  factors: ScoreFactor[];
  /** Fields the score could not use because the source didn't provide them. */
  missing: string[];
}

const DEFAULT_WEIGHTS: ScoreWeights = { budgetFit: 40, requirementFit: 35, evidence: 25 };

const CATEGORY_WEIGHTS: Record<string, Partial<ScoreWeights>> = {
  laptop: { budgetFit: 40, requirementFit: 35, evidence: 25 },
  smartphone: { budgetFit: 40, requirementFit: 30, evidence: 30 },
  headphones: { budgetFit: 35, requirementFit: 40, evidence: 25 },
  gadgets: { budgetFit: 40, requirementFit: 35, evidence: 25 },
};

function parseBudgetInr(budget?: string): number | null {
  if (!budget) return null;
  const m = budget.replace(/,/g, "").match(/(\d+(?:\.\d+)?)(\s*(?:k|lakh|l\b))?/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  const unit = m[2]?.toLowerCase().trim() ?? "";
  if (unit === "lakh" || unit === "l") return n * 100000;
  if (unit === "k") return n * 1000;
  return n;
}

function parsePriceInr(price: string | null): number | null {
  if (!price) return null;
  const m = price.replace(/,/g, "").match(/(\d+(?:\.\d+)?)(\s*(?:k|lakh|l\b))?/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = m[2]?.toLowerCase().trim() ?? "";
  if (unit === "lakh" || unit === "l") return n * 100000;
  if (unit === "k") return n * 1000;
  return n;
}

/** Whole-line input pinned down for tests: budget strings like "under ₹80,000". */
export function weightsFor(category: string, overrides?: Partial<ScoreWeights>): ScoreWeights {
  return { ...DEFAULT_WEIGHTS, ...CATEGORY_WEIGHTS[category], ...overrides };
}

export function scoreProduct(
  product: Product,
  requirements: string[],
  budget: string | undefined,
  category: string,
  weights: ScoreWeights = weightsFor(category),
  priorities: string[] = [],
): ScoreResult {
  const missing: string[] = [];
  const factors: ScoreFactor[] = [];

  /* 1. Budget & price fit — only from a verified price */
  const priceNum = parsePriceInr(product.price);
  const budgetNum = parseBudgetInr(budget);
  if (priceNum === null) missing.push("price");
  if (budgetNum === null) missing.push("budget");
  if (priceNum !== null && budgetNum !== null) {
    const fit = priceNum <= budgetNum ? 1 : Math.max(0, 1 - (priceNum - budgetNum) / budgetNum);
    factors.push({
      label: "Budget fit",
      points: Math.round(fit * weights.budgetFit),
      max: weights.budgetFit,
      detail: `₹${priceNum.toLocaleString("en-IN")} vs budget ₹${budgetNum.toLocaleString("en-IN")} (${Math.round(fit * 100)}% fit)`,
    });
  } else if (priceNum !== null) {
    factors.push({ label: "Price presence", points: weights.budgetFit * 0.5, max: weights.budgetFit, detail: `A price is stated (₹${priceNum.toLocaleString("en-IN")}) but the budget is unknown.` });
  } else {
    factors.push({ label: "Budget fit", points: 0, max: weights.budgetFit, detail: "No verified price from the source — cannot judge budget fit." });
  }

  /* 2. Requirement fit — keyword overlap between stated requirements and the
     product's name + retailer + snippet-backed specs; words the user flagged
     as priorities ("prioritize battery life") count double when matched. */
  const haystack = `${product.name} ${product.retailer ?? ""} ${product.specs.map((s) => `${s.key} ${s.value}`).join(" ")}`.toLowerCase();
  let reqWeightSum = 0;
  let matchedWeightSum = 0;
  const matched: string[] = [];
  for (const r of requirements) {
    const words = r.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 2);
    if (!words.length) continue;
    const weight = words.some((w) => priorities.includes(w)) ? 2 : 1;
    reqWeightSum += weight;
    if (words.some((w) => haystack.includes(w))) {
      matchedWeightSum += weight;
      matched.push(r);
    }
  }
  const reqFit = reqWeightSum ? matchedWeightSum / reqWeightSum : priorities.length ? 0 : 0.35;
  if (requirements.length || priorities.length) {
    factors.push({
      label: "Requirement fit",
      points: Math.round(reqFit * weights.requirementFit),
      max: weights.requirementFit,
      detail: `matched ${matched.length}/${requirements.length} stated requirements${priorities.length ? ` (priority weighting: ${priorities.join(", ")})` : ""}`,
    });
  }

  /* 3. Source evidence strength — only what the source verified */
  let evidencePoints = 0;
  if (product.retailer) evidencePoints += 8;
  if (product.rating !== null) evidencePoints += 8;
  else missing.push("rating");
  if (product.reviewCount !== null) evidencePoints += 5;
  else missing.push("review count");
  if (product.priceVeracity === "verified") evidencePoints += 4;
  evidencePoints = Math.min(evidencePoints, weights.evidence);
  factors.push({
    label: "Source evidence",
    points: evidencePoints,
    max: weights.evidence,
    detail:
      evidencePoints > 0
        ? `source explicitly provides ${[
            product.retailer && "retailer",
            product.rating !== null && "rating",
            product.reviewCount !== null && "review count",
            product.priceVeracity === "verified" && "verified price",
          ]
            .filter(Boolean)
            .join(", ")}`
        : "no verifiable source evidence available",
  });

  const maxScore = weights.budgetFit + weights.requirementFit + weights.evidence;
  const score = factors.reduce((sum, f) => sum + f.points, 0);
  return { score, maxScore, factors, missing: [...new Set(missing)] };
}

/** Ranked scoring for a set; ties broken by evidence, then name (deterministic). */
export function scoreRank(
  products: Product[],
  requirements: string[],
  budget: string | undefined,
  category: string,
  weights?: ScoreWeights,
  priorities: string[] = [],
): { product: Product; result: ScoreResult }[] {
  const w = weights ?? weightsFor(category);
  const evidencePts = (f: ScoreFactor) => (f.label === "Source evidence" ? f.points : 0);
  const withEvidence = products.map((p) => {
    const result = scoreProduct(p, requirements, budget, category, w, priorities);
    return { product: p, result, evidence: result.factors.reduce((s, f) => Math.max(s, evidencePts(f)), 0) };
  });
  return withEvidence
    .sort((a, b) => b.result.score - a.result.score || b.evidence - a.evidence || a.product.name.localeCompare(b.product.name))
    .map(({ product, result }) => ({ product, result }));
}
