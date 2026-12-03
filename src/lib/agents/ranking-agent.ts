/* Product Ranking Agent — ranks candidates against the user's requirements.
   Also supports a bounded revision round after evidence verification. */
import { runAgent } from "@/lib/agents/runner";
import { parseRanking, type Ranking } from "@/lib/agents/schemas";
import type { ProductListing } from "@/lib/agents/product-source";
import type { Discovery, PriceComparison, ReviewSummary } from "@/lib/agents/schemas";

const SYSTEM = `You rank up to 3 candidate product Types (not models you can't verify) for a shopper.
inputs: discovery requirements, price findings (all SAMPLES), review patterns, optional webSourceLeads.
webSourceLeads are UNVERIFIED search-result leads (title/url/snippet) — they may inform why/caution wording, but never treat a lead as a verified price, stock or rating.
Output keys:
{"mode":"heuristic_checklist",
 "items":[{"rank":1,"title":"generic candidate name, e.g. 'Mid-range all-rounder laptop'","why":"1-2 sentences tied to the user's requirements","caution":"1 honest caveat or trade-off"}]}
Every item must map to the user's stated requirements. Titles must be generic types, never specific purchasable SKUs, and never presented as live market facts.`;

interface RankInput {
  discovery: Discovery;
  price?: PriceComparison;
  reviews?: ReviewSummary;
  message: string;
  revision?: {
    attempt: number;
    previous: Ranking;
    flags: string[];
  };
  webLeads?: ProductListing[];
}

function inputJson(rank: RankInput): string {
  const payload: Record<string, unknown> = {
    requirements: rank.discovery.requirements,
    preferences: rank.discovery.preferences,
    budget: rank.discovery.budget,
    category: rank.discovery.category,
    priceNotes: rank.price?.guidance ?? [],
    priceFindings: rank.price?.findings ?? [],
    reviewPros: rank.reviews?.pros ?? [],
    reviewCons: rank.reviews?.cons ?? [],
    userMessage: rank.message.slice(0, 600),
  };
  if (rank.revision) {
    payload.revision = {
      attempt: rank.revision.attempt,
      previousItems: rank.revision.previous.items,
      verifierFlags: rank.revision.flags,
    };
  }
  if (rank.webLeads?.length) {
    payload.webSourceLeads = rank.webLeads.slice(0, 5).map((l) => ({
      title: l.title,
      url: l.url,
      snippet: l.snippet?.slice(0, 200) ?? "",
      price: l.price,
    }));
  }
  return JSON.stringify(payload);
}

export async function runRankingAgent(
  discovery: Discovery,
  price: PriceComparison | undefined,
  reviews: ReviewSummary | undefined,
  message: string,
  revision?: RankInput["revision"],
  webLeads?: ProductListing[],
  signal?: AbortSignal,
): Promise<{ data: Ranking; run: import("@/lib/agents/schemas").AgentRunMeta }> {
  return runAgent("ranking", parseRanking, SYSTEM, inputJson({ discovery, price, reviews, message, revision, webLeads }), signal);
}

export function rankingFallback(discovery: Discovery): Ranking {
  const budget = discovery.budget ? ` within ${discovery.budget}` : "";
  return {
    mode: "heuristic_checklist",
    items: [
      {
        rank: 1,
        title: `Balanced ${discovery.category} pick${budget} (generic type)`,
        why: "Would meet the stated requirements based on the checklist so far.",
        caution: "Verify current prices; the checklist is not live market data.",
      },
    ],
  };
}
