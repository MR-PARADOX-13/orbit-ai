/* Price Comparison Agent. Runs in heuristic_checklist mode unless a live
   product source is configured (SERPAPI_API_KEY, see product-source.ts).
   Findings from the checklist are always isLive:false; findings from the live
   source are the only isLive:true data. It never presents samples as market data. */
import { runAgent } from "@/lib/agents/runner";
import { parsePrice, type PriceComparison } from "@/lib/agents/schemas";
import type { ProductListing } from "@/lib/agents/product-source";
import type { Discovery } from "@/lib/agents/schemas";

const SYSTEM = `You are the price-comparison step of a shopping assistant. You have NO live access to prices, offers or stock — you knowledge-cutoff product/price notions are SAMPLES at best.
Output keys:
{"mode":"heuristic_checklist",
 "findings":[{"product":"candidate type described generically, e.g. 'mid-range all-rounder'","price":"category-typical ₹ range labelled (sample)","vendor":"","isLive":false}],
 "guidance":["2-4 concrete, generic budget evaluation checks for this user"]}
Never state a current market price as fact. Every finding is a sample and must read as one. With live vendor rows, prices reading exactly "Price not verified" stay unverified — never guess a number for them.`;

export async function runPriceAgent(
  discovery: Discovery,
  message: string,
  liveRows: ProductListing[] = [],
  signal?: AbortSignal,
): Promise<{ data: PriceComparison; run: import("@/lib/agents/schemas").AgentRunMeta }> {
  // Live source rows (web leads) are supplied by the pipeline; a row only becomes
  // live when its title matches one of these verbatim.
  const rows = liveRows.slice(0, 5);
  const res = await runAgent(
    "price",
    parsePrice,
    rows.length
      ? `${SYSTEM} Live vendor rows (web leads — snippets are leads, not truth) follow; embed them verbatim with isLive:true: ${JSON.stringify(rows).slice(0, 1600)}`
      : SYSTEM,
    JSON.stringify({ requirements: discovery.requirements, preferences: discovery.preferences, budget: discovery.budget, category: discovery.category, userMessage: message.slice(0, 600) }),
    signal,
  );
  // Guardrail: model-sample rows stay isLive:false; a row only becomes live when
  // its title matches a real source row verbatim
  const liveTitles = new Set(rows.map((f) => f.title));
  const safe: PriceComparison = {
    ...res.data,
    findings: res.data.findings.map((f) => ({ ...f, isLive: liveTitles.has(f.product) })),
    mode: rows.length ? "live_data" : res.data.mode,
  };
  return { data: safe, run: res.run };
}

export function priceHeuristicFallback(discovery: Discovery): PriceComparison {
  const budget = discovery.budget ?? "unset budget";
  return {
    mode: "heuristic_checklist",
    findings: [],
    guidance: [
      `Check the user's stated budget ("${budget}") against typical ${discovery.category} tiers before trusting any list price.`,
      "Compare total cost of ownership, not just sticker price.",
      "When real data returns (live mode), replace these checks with vendor quotes.",
    ],
  };
}
