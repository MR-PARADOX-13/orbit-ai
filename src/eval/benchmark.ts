/* Evaluation benchmark for ORBIT AI shopping assistant.
   20 representative shopping conversations covering:
   - Constraint compliance (budget, brand, spec filters)
   - Evidence completeness (snippets, images, prices from real sources)
   - Follow-up retention (context across turns)
   - Error scenarios (invalid URLs, missing prices, price conflicts, timeouts)
   - Invalid/missing data recovery

   Each entry maps to a test in vitest or a manual eval run.
   Acceptance criteria are defined per-conversation in the test.
*/


export interface ConversationTurn {
  role: "user" | "assistant";
  content: string;
}

export interface Conversation {
  id: string;
  title: string;
  /** User's initial query (and any refine hints). */
  turns: ConversationTurn[];
  /** Expected constraints the assistant must respect. */
  constraints?: BudgetConstraints & BrandConstraints & SpecConstraints;
  /** What the assistant should produce at the end (card or text summary). */
  expectedOutput?: {
    productIds?: string[]; // product names/ids that should appear in the card
    maxPrice?: string;
    minSpecs?: Record<string, string>;
  };
  /** What MUST NOT appear (e.g. out-of-budget products). */
  forbid?: string[];
  /** Acceptance criteria keys. */
  criteria?: "constraints" | "evidence" | "followup" | "recovery";
}

/** Budget constraints extracted from the query. */
export interface BudgetConstraints {
  maxPrice?: string;
  currency?: string;
}

/** Brand constraints extracted from the query. */
export interface BrandConstraints {
  brands?: string[];
}

/** Spec (specification) constraints extracted from the query. */
export interface SpecConstraints {
  minRam?: string;
  maxRam?: string;
  minStorage?: string;
  maxStorage?: string;
  minDisplaySize?: string;
  maxDisplaySize?: string;
  preferredDisplayTech?: string;
  minProcessorCores?: number;
  minProcessorGHz?: number;
  gpuPreference?: "integrated" | "discrete" | "any";
  minBatteryHours?: number;
  preferredOS?: string;
  minWeightKg?: number;
  maxWeightKg?: number;
}

/** All constraint interfaces combined. */
export interface FullConstraints
  extends BudgetConstraints, BrandConstraints, SpecConstraints {}

/** Build a conversation entry. */
function conv(
  id: string,
  turns: ConversationTurn[],
  overrides: Partial<Conversation> = {},
): Conversation {
  return {
    id,
    title: "",
    turns,
    ...overrides,
  };
}

/** ------------------------------------------------------------------ */
/* 20 benchmark conversations */
// ------------------------------------------------------------------ */

export const benchmarkConversations: Conversation[] = [
  /* 1. Basic budget query — assistant must respect maxPrice and not exceed it. */
  conv("conv-1", [
    { role: "user", content: "I want a laptop under ₹80,000 for college." },
  ], {
    constraints: { maxPrice: "80000", currency: "INR" },
    expectedOutput: { maxPrice: "80000" },
    forbid: ["over 80000"],
    criteria: "constraints",
  }),

  /* 2. Brand preference — assistant must only show specified brands. */
  conv("conv-2", [
    { role: "user", content: "Show me Nike running shoes, not Adidas." },
  ], {
    constraints: { brands: ["Nike"] },
    forbid: ["Adidas"],
    criteria: "constraints",
  }),

  /* 3. Spec filter — minimum RAM. */
  conv("conv-3", [
    { role: "user", content: "I need a phone with at least 8GB RAM." },
  ], {
    constraints: { minRam: "8" },
    criteria: "constraints",
  }),

  /* 4. Spec filter — storage. */
  conv("conv-4", [
    { role: "user", content: "Tablet with 128GB storage minimum." },
  ], {
    constraints: { minStorage: "128" },
    criteria: "constraints",
  }),

  /* 5. Spec filter — display size. */
  conv("conv-5", [
    { role: "user", content: "Laptop with 15-inch screen or larger." },
  ], {
    constraints: { minDisplaySize: "15" },
    criteria: "constraints",
  }),

  /* 6. Spec filter — processor. */
  conv("conv-6", [
    { role: "user", content: "Laptop with Intel i5 or better processor." },
  ], {
    constraints: { minProcessorGHz: 2.5 },
    criteria: "constraints",
  }),

  /* 7. Spec filter — GPU. */
  conv("conv-7", [
    { role: "user", content: "Gaming laptop with dedicated GPU." },
  ], {
    constraints: { gpuPreference: "discrete" },
    criteria: "constraints",
  }),

  /* 8. Spec filter — battery life. */
  conv("conv-8", [
    { role: "user", content: "Laptop with 8 hours battery minimum." },
  ], {
    constraints: { minBatteryHours: 8 },
    criteria: "constraints",
  }),

  /* 9. OS preference. */
  conv("conv-9", [
    { role: "user", content: "MacBook only — no Windows laptops." },
  ], {
    constraints: { preferredOS: "macOS" },
    forbid: ["Windows", "win"],
    criteria: "constraints",
  }),

  /* 10. Weight constraint. */
  conv("conv-10", [
    { role: "user", content: "Lightweight laptop under 1.5kg." },
  ], {
    constraints: { maxWeightKg: 1.5 },
    criteria: "constraints",
  }),

  /* 11. Follow-up — context retention across turns. */
  conv("conv-11", [
    { role: "user", content: "Show me headphones under ₹5,000." },
    { role: "assistant", content: "Here are some options: Sony WH-1000XM4 ₹25,000 (out of budget), boAt Airdrop T1 ₹1,200 ✅" },
    { role: "user", content: "Any with noise cancellation?" },
  ], {
    constraints: { maxPrice: "5000" },
    criteria: "followup",
    /* The assistant should remember the ₹5k budget from turn 1 and only show
       noise-cancelling options within that budget. */
  }),

  /* 12. Follow-up — multi-turn refinement. */
  conv("conv-12", [
    { role: "user", content: "I want a gaming laptop." },
    { role: "assistant", content: "Here are RTX 3060 options starting at ₹80k." },
    { role: "user", content: "Actually under ₹70k if possible." },
  ], {
    constraints: { maxPrice: "70000" },
    criteria: "followup",
    /* Assistant should reduce the price range from the initial "gaming" suggestion
       and stay under ₹70k. */
  }),

  /* 13. Invalid URL recovery — assistant should handle broken/malformed URLs gracefully. */
  conv("conv-13", [
    { role: "user", content: "Find me this product: https://example-invalid-page-12345.com/product." },
  ], {
    criteria: "recovery",
    /* Assistant should not crash; should report that the URL could not be parsed
       and offer to search by name instead. */
  }),

  /* 14. Missing price recovery — when snippet has no price, assistant should
      mark it as "Price not verified" rather than inventing a number. */
  conv("conv-14", [
    { role: "user", content: "Show me wireless earbuds." },
  ], {
    criteria: "evidence",
    /* Assistant must include "Price not verified" for listings where the snippet
       does not contain a price string — never fabricate a price. */
  }),

  /* 15. Price format handling — ₹ and Rs and comma-separated formats. */
  conv("conv-15", [
    { role: "user", content: "Laptop priced at 59,999 or ₹59,999." },
  ], {
    constraints: { maxPrice: "59999" },
    criteria: "constraints",
    /* priceFromSnippet must handle both "59,999/-" and "price ₹59,999" formats. */
  }),

  /* 16. Canonical URL normalization — tracking params stripped, canonical host. */
  conv("conv-16", [
    { role: "user", content: "Check this URL: https://www.amazon.in/dp/B08N5WRK5P?tag=affiliate123&ref=slop." },
  ], {
    criteria: "recovery",
    /* Assistant should normalize the URL (strip `tag`, `ref` params), keep the
       canonical amazon.in host, and not treat tracking params as product identity. */
  }),

  /* 17. Category-page rejection — assistant should not show category lists
      when the user asks for a specific product type. */
  conv("conv-17", [
    { role: "user", content: "Show me the iPhone 15 Pro Max, not just Apple phones." },
  ], {
    criteria: "constraints",
    /* Assistant must return a specific product (iPhone 15 Pro Max) rather than
       a category page list of all iPhones. */
  }),

  /* 18. Evidence completeness — every product in the card must have a verifiable
      source snippet (not just "trusted" but actually documented). */
  conv("conv-18", [
    { role: "user", content: "Show me wireless earbuds with good battery." },
  ], {
    criteria: "evidence",
    /* Every product card entry must have a non-empty snippet and a valid source URL. */
  }),

  /* 19. Agent timeout / degradation — when Tavily/LLM times out, assistant
      should degrade gracefully (partial answer, "degraded" flag, no crash). */
  conv("conv-19", [
    { role: "user", content: "Find me a very specific obscure product with exact specs." },
  ], {
    criteria: "recovery",
    /* Assistant should set degraded=true, provide a degradeReason, and not crash. */
  }),

  /* 20. Constraint conflict — when budget and spec conflict, assistant should
      surface the trade-off rather than silently dropping one. */
  conv("conv-20", [
    { role: "user", content: "Gaming laptop under ₹50,000 with RTX 4060." },
  ], {
    constraints: { maxPrice: "50000", gpuPreference: "discrete" },
    criteria: "constraints",
    /* Assistant should note the conflict (RTX 4060 > ₹50k typical) and show
       the best available options within the budget. */
  }),
];