import { describe, it, expect, vi, beforeEach } from "vitest";
/* MAstra's result is a discriminated union on status; the payload only exists
   on the success branch. Narrowing helper keeps the tests honest. */
function resultOf(out: { status: unknown }): Record<string, unknown> {
  if (out.status !== "success") throw new Error(`workflow failed: ${JSON.stringify(out)}`);
  return (out as unknown as { result: Record<string, unknown> }).result;
}

/* Deterministic workflow tests: every LLM agent is mocked, the pure phases
   (gates, dedupe, scoring) run for real. No network, no provider keys. */

vi.mock("@/lib/specification", () => ({
  fallbackSpecification: (m: string) => ({ 
    category: "laptop", 
    budgetInr: 80000, 
    currency: "INR", 
    mustHave: [], 
    preferences: [], 
    exclusions: [], 
    uncertain: [], 
    priorities: [], 
    modelTokens: [], 
    intendedUse: "coding", 
    condition: "new", 
    rawMessage: m 
  }),
  runSpecificationAgent: vi.fn(async () => ({
    data: { 
      category: "laptop", 
      budgetInr: 80000, 
      currency: "INR", 
      mustHave: [], 
      preferences: [], 
      exclusions: [], 
      uncertain: [], 
      priorities: [], 
      modelTokens: [], 
      intendedUse: "coding", 
      condition: "new", 
      rawMessage: "test" 
    },
    run: { agent: "specification", model: "mock-specification" },
  })),
}));

vi.mock("@/lib/agents/orchestrator", () => ({
  fallbackPlan: (m: string) => ({ intent: "find_products", extractCategory: m, needPriceComparison: true, needReviewAnalysis: false }),
  orchestrate: vi.fn(async () => ({
    data: { intent: "find_products", extractCategory: "test", needPriceComparison: true, needReviewAnalysis: false },
    run: { agent: "orchestrator", model: "mock-plan" },
  })),
}));
vi.mock("@/lib/agents/discovery", () => ({
  fallbackDiscovery: (m: string) => ({ requirements: [m], preferences: [], budget: null, category: "general" }),
  runDiscovery: vi.fn(async () => ({
    data: { requirements: ["16 GB RAM"], preferences: [], budget: "₹80,000", category: "laptop" },
    run: { agent: "discovery", model: "mock-discovery" },
  })),
}));
vi.mock("@/lib/agents/price-agent", () => ({
  priceHeuristicFallback: () => ({ mode: "heuristic_checklist", note: "no price" }),
  runPriceAgent: vi.fn(async () => ({
    data: { mode: "live_data", note: "mock price" },
    run: { agent: "price", model: "mock-price" },
  })),
}));
vi.mock("@/lib/agents/review-agent", () => ({
  reviewsHeuristicFallback: () => ({ mode: "heuristic_checklist", note: "no reviews" }),
  runReviewsAgent: vi.fn(async () => ({
    data: { mode: "live_data", note: "mock reviews" },
    run: { agent: "reviews", model: "mock-reviews" },
  })),
}));
vi.mock("@/lib/agents/ranking-agent", () => ({
  rankingFallback: () => ({ mode: "heuristic_checklist", items: [] }),
  runRankingAgent: vi.fn(async () => ({
    data: {
      mode: "live_data",
      items: [{ rank: 1, title: "Lead A", why: "fits", caution: undefined }],
    },
    run: { agent: "ranking", model: "mock-ranking" },
  })),
}));
vi.mock("@/lib/agents/evidence-agent", () => ({
  runEvidenceAgent: vi.fn(async () => ({
    data: { verdict: "supported", flags: [] },
    run: { agent: "evidence", model: "mock-evidence" },
  })),
}));
vi.mock("@/lib/agents/final-answer", () => ({
  fallbackMarkdown: () => "fallback guidance",
  composeFinalAnswer: vi.fn(async () => ({
    content: "# Final answer",
    model: "mock-final",
    usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 },
  })),
}));
let searchCalls = 0;
vi.mock("@/lib/agents/product-source", () => ({
  getProductSource: vi.fn(() => ({
    kind: "tavily",
    search: async () => {
      searchCalls++;
      return [
      { title: "Lenovo IdeaPad Slim 5 16GB RAM", url: "https://www.flipkart.com/lenovo-ideapad-slim-5/p/itm123", snippet: "₹62,990 16 GB RAM", publishedTime: "2025-09-01" },
      { title: "HP Pavilion 14 16GB 512GB SSD", url: "https://www.amazon.in/dp/B09HT9G4BR", snippet: "₹58,990 good keyboard", publishedTime: "2025-08-01" },
      { title: "Dell Inspiron 15 16GB RTX 3050", url: "https://www.croma.com/dell-inspiron-15/p/itm456", snippet: "₹72,990 gaming laptop", publishedTime: "2025-07-01" },
      ];
    },
  })),
  retailerSpecificQueries: vi.fn(() => []),
  searchRetailers: vi.fn(async () => []),
}));
vi.mock("@/lib/products/extract-image", () => ({
  fetchProductImage: vi.fn(async () => undefined),
}));
vi.mock("@/lib/agents/llm-client", async (importOriginal) => ({
  ...((await importOriginal()) as object),
}));

import { runOrbitWorkflow } from "@/lib/agents/orbit-workflow";
import { getProductSource } from "@/lib/agents/product-source";
import { normalizeProduct } from "@/lib/products/schema";

const src = getProductSource();
const listings = await src.search({ q: "x", budget: undefined }, undefined);
/* The real normalize + isIndividual logic feeds the validate step; mirror it to
   build candidates whose URLs truthfully look like product pages. */
const asProducts = listings
  .filter((l) => l.title && l.url)
  .map((l) => normalizeProduct(l, "tavily"))
  .filter((p) => p.name !== "Unknown product");

const baseInput = { message: "best laptop for coding under Rs 80000", history: [], deadlineAt: Date.now() + 60_000 };

describe("orbit workflow (Mastra)", () => {
  beforeEach(() => {
    searchCalls = 0;
    vi.clearAllMocks();
  });

  it("runs all seven steps on a fresh query: spec → intent → search → agents → answer", async () => {
    const out = await runOrbitWorkflow(baseInput);
    expect(out.status).toBe("success");
    const r = resultOf(out);
    const runs = r.runs as Array<{ agent: string }>;
    const agents = runs.map((x) => x.agent);
    // Verify the workflow completes with all expected agents (spec agent tested separately)
    expect(agents).toContain("orchestrator");
    expect(agents).toContain("discovery");
    expect(agents).toContain("price");
    expect(agents).toContain("ranking");
    expect(agents).toContain("evidence");
    expect(agents).toContain("final-answer");
    expect(r.answer).toBe("# Final answer");
    expect(r.degrades).toEqual([]);
    expect((r.webLeads as unknown[]).length).toBe(3);
  });

  it("follow-up re-rank: products in → no live search, re-rank run recorded", async () => {
    const out = await runOrbitWorkflow({ ...baseInput, products: asProducts });
    expect(out.status).toBe("success");
    const r = resultOf(out);
    const agents = (r.runs as Array<{ agent: string }>).map((x) => x.agent);
    expect(agents).toContain("re-rank");
    expect(searchCalls).toBe(0);
  });

  it("passed deadline → everything degrades, nothing crashes", async () => {
    const out = await runOrbitWorkflow({ ...baseInput, deadlineAt: Date.now() - 1 });
    expect(out.status).toBe("success");
    const r = resultOf(out);
    expect((r.degrades as string[]).length).toBeGreaterThan(0);
    expect((r.runs as unknown[]).length).toBe(0);
    expect(String(r.answer).length).toBeGreaterThan(0);
    expect(r.answerDegraded).toContain("final-answer-fallback");
  });

  it("agent LLM failures degrade with the contract fallbacks (config-free CI path)", async () => {
    // Price agent throwing a provider LLMError must not crash the workflow.
    const { runPriceAgent } = await import("@/lib/agents/price-agent");
    const { priceHeuristicFallback } = await import("@/lib/agents/price-agent");
    (runPriceAgent as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("simulated failure"));
    const out = await runOrbitWorkflow(baseInput);
    expect(out.status).toBe("success");
    const r = resultOf(out);
    expect((r.degrades as string[])).toContain("price-fallback");
    expect(r.price).toEqual(priceHeuristicFallback({} as never));
    expect(String(r.answer).length).toBeGreaterThan(0);
  });

  it("empty search results set productsLimited and degrade", async () => {
    const { getProductSource } = await import("@/lib/agents/product-source");
    (getProductSource as unknown as ReturnType<typeof vi.fn>).mockReturnValueOnce({
      kind: "tavily",
      search: async () => {
        searchCalls++;
        return [];
      },
    });
    const out = await runOrbitWorkflow(baseInput);
    const r = resultOf(out);
    expect(r.degraded).toBe(true);
    expect((r.degrades as string[]).join(" ")).toMatch(/no results/);
  });

  it("category-page-only results → refinedQueryHint in degrades and productsLimited", async () => {
    const { getProductSource } = await import("@/lib/agents/product-source");
    (getProductSource as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      kind: "tavily",
      search: vi.fn(async () => {
        searchCalls++;
        return [
          { title: "Best laptops under 80000 in India (2026)", url: "https://www.example.in/laptops", snippet: "top picks start at ₹62,990", publishedTime: "2026-10-01" },
          { title: "Top 10 gaming laptops 2026", url: "https://www.techguide.in/top-gaming-laptops", snippet: "gaming laptops compared", publishedTime: "2026-09-15" },
        ];
      }),
    });
    const out = await runOrbitWorkflow(baseInput);
    expect(out.status).toBe("success");
    const r = resultOf(out);
    expect(r.productsLimited).toBe(true);
    expect(r.degraded).toBe(true);
    const degrades = r.degrades as string[];
    expect(degrades.some((d) => d.includes("category/listicle pages"))).toBe(true);
    const refinedHint = (r as Record<string, unknown>).refinedQueryHint as string | undefined;
    expect(refinedHint).toBeDefined();
    expect(typeof refinedHint).toBe("string");
    expect(refinedHint!.length).toBeGreaterThan(0);
  });

  it("answer usage is reported (final agent token mapping)", async () => {
    const out = await runOrbitWorkflow(baseInput);
    const r = resultOf(out);
    const agents = (r.runs as Array<{ agent: string; usage?: unknown }>).map((x) => x.agent);
    expect(agents).toContain("final-answer");
    const finalRun = (r.runs as Array<{ agent: string; usage?: { totalTokens: number } }>).find((x) => x.agent === "final-answer");
    expect(finalRun?.usage?.totalTokens).toBe(3);
  });
});
