/* Price Comparison Agent. There is NO live product-data source configured in
   this build, so the agent runs in heuristic_checklist mode — it evaluates
   claims *shape* (budget realism, slot needs), and its findings are always
   isLive:false. It must never present numbers as market data. */
import { runAgent } from "@/lib/agents/runner";
import { parsePrice, type PriceComparison } from "@/lib/agents/schemas";
import type { Discovery } from "@/lib/agents/schemas";

const SYSTEM = `You are the price-comparison step of a shopping assistant. You have NO live access to prices, offers or stock — you knowledge-cutoff product/price notions are SAMPLES at best.
Output keys:
{"mode":"heuristic_checklist",
 "findings":[{"product":"candidate type described generically, e.g. 'mid-range all-rounder'","price":"category-typical ₹ range labelled (sample)","vendor":"","isLive":false}],
 "guidance":["2-4 concrete, generic budget evaluation checks for this user"]}
Never state a current market price as fact. Every finding is a sample and must read as one.`;

export async function runPriceAgent(
  discovery: Discovery,
  message: string,
  signal?: AbortSignal,
): Promise<{ data: PriceComparison; run: import("@/lib/agents/schemas").AgentRunMeta }> {
  const res = await runAgent(
    "price",
    parsePrice,
    SYSTEM,
    JSON.stringify({ requirements: discovery.requirements, preferences: discovery.preferences, budget: discovery.budget, category: discovery.category, userMessage: message.slice(0, 600) }),
    signal,
  );
  // Guardrail: this build has no live data source — force-sample any live claims
  const safe: PriceComparison = { ...res.data, findings: res.data.findings.map((f) => ({ ...f, isLive: false })) };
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
