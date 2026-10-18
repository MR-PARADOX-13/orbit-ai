/* Review Analysis Agent. No live review source is configured, so it produces
   durable, known patterns about categories — always labelled heuristic —
   and never claims to quote specific reviews, scores or counts. */
import { runAgent } from "@/lib/agents/runner";
import { parseReviews, type ReviewSummary } from "@/lib/agents/schemas";
import type { Discovery } from "@/lib/agents/schemas";
import type { PriceComparison } from "@/lib/agents/schemas";

const SYSTEM = `You summarize what shoppers commonly report about a category of products. You have NO live review feeds; you rely on well-known, long-standing patterns.
Output keys:
{"mode":"heuristic_checklist",
 "pros":["2-3 recurring strengths shoppers report for this category"],
 "cons":["2-3 common complaints or pitfalls"],
 "guidance":["2-4 checks the user should run for this purchase"]}
Never cite specific models' review counts, star ratings or quoted reviews — speak in category-level patterns and label uncertain items "unsourced".`;

export async function runReviewsAgent(
  discovery: Discovery,
  price: PriceComparison | undefined,
  signal?: AbortSignal,
): Promise<{ data: ReviewSummary; run: import("@/lib/agents/schemas").AgentRunMeta }> {
  return runAgent(
    "reviews",
    parseReviews,
    SYSTEM,
    JSON.stringify({ category: discovery.category, requirements: discovery.requirements, priceNotes: price?.guidance ?? [] }),
    signal,
  );
}

export function reviewsHeuristicFallback(discovery: Discovery): ReviewSummary {
  return {
    mode: "heuristic_checklist",
    pros: [],
    cons: [],
    guidance: [
      `Scan recent verified-buyer reviews for the ${discovery.category} shortlist before purchase.`,
      "Weight 3-star reviews most — they surface dealbreakers.",
    ],
  };
}
