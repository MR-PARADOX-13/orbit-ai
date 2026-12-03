/* Shopping Assistant / Orchestrator — classifies each user turn and decides
   which downstream agents are needed. Runs first, alone. */
import { runAgent } from "@/lib/agents/runner";
import { parsePlan, type Plan } from "@/lib/agents/schemas";
import type { LLMHistoryItem } from "@/lib/agents/orchestrator-types";

const SYSTEM = `You plan a shopping-assistant pipeline. The user is shopping or asking a shopping-adjacent question.
Classify intent and choose agents:
- "shopping_request": user names/browses concrete products or categories (compare, recommend, best X under budget).
- "general_shopping_advice": asks how to shop, what to look for, methodology; no concrete products.
- "smalltalk_or_meta": greetings, small talk, questions about ORBIT itself.
Agents:
- discovery: extracts requirements for concrete products (enable when shopping_request with identifiable category).
- price: needs actual price findings; can only produce a placeholder-based checklist unless live data exists (still enable for compare requests).
- reviews: summarizes review-style pros/cons; enable only with price for concrete products.
Keep brief ≤ 70 words. Don't mention agents to the user.`;

interface PlanUser extends Record<string, unknown> {
  message: string;
  history: LLMHistoryItem[];
}

export async function orchestrate(
  message: string,
  history: LLMHistoryItem[],
  signal?: AbortSignal,
): Promise<{ data: Plan; run: import("@/lib/agents/schemas").AgentRunMeta }> {
  const user: PlanUser = {
    message: message.slice(0, 1200),
    history: history.slice(-6),
  };
  return runAgent("orchestrator", parsePlan, SYSTEM, JSON.stringify(user), signal);
}

export function fallbackPlan(message: string): Plan {
  const m = message.toLowerCase();
  const shoppingish = /laptop|phone|headphone|earbud|speaker|camera|watch|tablet|monitor|keyboard|mouse|gadget|tv|gaming|buy|purchase|price|compare|recommend|best|under /.test(m);
  const concrete = shoppingish && /best|compare|under|recommend|which|top|vs/.test(m);
  return {
    intent: shoppingish ? (concrete ? "shopping_request" : "general_shopping_advice") : "smalltalk_or_meta",
    needPriceComparison: Boolean(concrete),
    needReviewAnalysis: Boolean(concrete),
    useDiscoveryAgent: Boolean(shoppingish),
    brief: `Rule-based fallback for: ${message.slice(0, 200)}`,
  };
}
