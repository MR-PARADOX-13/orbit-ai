/* Product Discovery Agent — extracts structured requirements from the user's
   shopping message. No external data. */
import { runAgent } from "@/lib/agents/runner";
import { parseDiscovery, type Discovery } from "@/lib/agents/schemas";

const SYSTEM = `Extract shopping requirements from the user's message. Output:
{"requirements": ["must-have features, facts the user stated"],
 "preferences": ["nice-to-haves, style/brand hints"],
 "budget": "your best guess or blank string",
 "category": "one of laptop|smartphone|headphones|gadgets|other"}
Rules: extract only from the user's words; never invent or guess facts; keep every array item short; empty arrays are valid.`;

export async function runDiscovery(
  message: string,
  recent: string,
  signal?: AbortSignal,
): Promise<{ data: Discovery; run: import("@/lib/agents/schemas").AgentRunMeta }> {
  return runAgent(
    "discovery",
    parseDiscovery,
    SYSTEM,
    JSON.stringify({ message: message.slice(0, 1200), recentContext: recent.slice(0, 600) }),
    signal,
  );
}

export function fallbackDiscovery(message: string): Discovery {
  const m = message.toLowerCase();
  let category = "gadgets";
  if (/laptop|macbook|notebook/.test(m)) category = "laptop";
  else if (/phone|smartphone|iphone|android/.test(m)) category = "smartphone";
  else if (/headphone|earbud|speaker|audio/.test(m)) category = "headphones";
  const budget = m.match(/(?:under|below|upto|up to|max)\s*(?:₹|rs\.?|inr)?\s*([\d,]{3,12})/);
  return {
    requirements: [],
    preferences: [],
    budget: budget ? `under ₹${budget[1]}` : undefined,
    category,
  };
}
