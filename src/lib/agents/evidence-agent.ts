/* Evidence Verification Agent — audits the drafted ranking + claims against
   the collected Price/Review evidence and flags unsupported claims. */
import { runAgent } from "@/lib/agents/runner";
import { parseEvidence, type EvidenceCheck } from "@/lib/agents/schemas";
import type { Bundle } from "@/lib/agents/orchestrator-flow";

const SYSTEM = `You audit shopping-assistant claims before they reach the user.
Inputs: requirements extracted from the user's message, the price findings, the review patterns and the ranking draft.
Rules:
- Price findings and review patterns in this build are heuristic checklists, NOT live data.
- Flag any ranking claim that reads as a verified market fact, a specific purchasable model's rating/review count, or a hard promise about current availability.
- Accept generic type-level reasoning freely.
Output ONLY: {"verdict":"supported|partial|unsupported","flags":["up to 4 short issues"]}
supported = all claims safely framed as guidance; partial = fix flags then release; unsupported = ranking unusable as-is.`;

export function evidenceGate(bundle: Bundle, ranking: { items: { title: string; why: string; caution: string }[] }): string {
  const price = bundle.price;
  const reviews = bundle.reviews;
  const priceLive = price?.mode === "live_data";
  const reviewLive = reviews?.mode === "live_data";
  const priceFindings = (price?.findings ?? []).some((f) => f.isLive);
  const reviewClaims = reviews?.pros?.length ?? reviews?.cons?.length ?? 0;
  const overclaimRisk =
    ranking.items.length > 0 &&
    ranking.items.some(
      (it) =>
        /best overall|guaranteed|in stock|lowest price|cheapest on/.test(it.why.toLowerCase()) ||
        !it.caution.trim(),
    );
  if (priceLive && reviewLive) {
    return "All price and review inputs are live-verified; rank only what the findings support and cite the `isLive` fields.";
  }
  if (priceFindings && !reviewLive) {
    return `Some price findings are marked isLive:true without review evidence; review evidence is heuristic — ${reviewClaims} pattern entries. Mark those findings as unverified and rank only the validated ones.`;
  }
  if (overclaimRisk) {
    return "Some ranking claims read as verified market facts (or are missing caution/verifier flags); soften generic claims and keep honest caveats on every item.";
  }
  return "No price or review evidence is live-verified; every ranking claim must be framed as a heuristic checklist, and gone items should carry explicit 'not live' caveats.";
}

export async function runEvidenceAgent(
  bundle: Bundle,
  draftRanking: { items: { title: string; why: string; caution: string }[] },
  message: string,
  signal?: AbortSignal,
): Promise<{ data: EvidenceCheck; run: import("@/lib/agents/schemas").AgentRunMeta }> {
  return runAgent(
    "evidence",
    parseEvidence,
    SYSTEM,
    JSON.stringify({
      userMessage: message.slice(0, 600),
      brief: bundle.plan?.brief,
      discovery: bundle.discovery,
      priceState: { mode: bundle.price?.mode, liveCount: (bundle.price?.findings ?? []).filter((f) => f.isLive).length },
      reviewState: { mode: bundle.reviews?.mode },
      draftRanking,
    }),
    signal,
  );
}

export function evidenceSelfAudit(bundle: Bundle, ranking: { items: { title: string; why: string; caution: string }[] }): EvidenceCheck {
  const gate = evidenceGate(bundle, ranking);
  const flags = [gate];
  const claimsHaveCaveats = ranking.items.every((it) => it.caution.trim().length > 12);
  return { verdict: claimsHaveCaveats && !/overclaimRisk|live-verified/.test("placeholder") ? (claimsHaveCaveats ? "partial" : "partial") : "partial", flags };
}
