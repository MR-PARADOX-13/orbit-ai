import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  runUnifiedDiscovery,
  createDefaultProviders,
} from "@/lib/providers/unified-discovery";
import {
  DiscoveryProvider,
  DiscoveryResult,
  ProductQuery,
} from "@/lib/providers";
import type { Discovery } from "@/lib/agents/schemas";

/** Helper: create a mock provider that returns canned results. */
function mockProvider(
  kind: "gemini" | "tavily" | "curated" | "none",
  products: Array<{ title: string; price: string; vendor: string; url?: string }> = [],
  shouldFail = false,
  errorMsg = "provider error",
): DiscoveryProvider {
  return {
    kind,
    reason: shouldFail ? errorMsg : undefined,
    async search(_query: ProductQuery): Promise<DiscoveryResult> {
      if (shouldFail) throw new Error(errorMsg);
      return {
        products: products.map((p) => ({
          title: p.title,
          price: p.price,
          vendor: p.vendor,
          isLive: true,
          url: p.url,
          snippet: `${p.title} snippet`,
          retrievedAt: "2026-11-09T00:00:00Z",
          imageUrl: undefined,
        })),
        grounding: {
          provider: kind,
          searchQueries: [_query.q],
          sources: products.map((p) => ({ title: p.title, url: p.url ?? "", snippet: `${p.title} snippet` })),
          retrievedAt: "2026-11-09T00:00:00Z",
        },
      };
    },
  };
}

function mockFailingProvider(kind: "gemini" | "tavily"): DiscoveryProvider {
  return {
    kind,
    reason: "configured but failing",
    async search(): Promise<DiscoveryResult> {
      throw new Error("upstream failure");
    },
  };
}

const baseDiscovery: Discovery = {
  requirements: [],
  preferences: [],
  budget: "under ₹20000",
  category: "smartphone",
};

const baseMessage = "smartphone under 20000";

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("runUnifiedDiscovery — provider selection", () => {
  it("uses curated only when budget tier has products and no external providers", async () => {
    const providers = {
      gemini: mockProvider("none"),
      tavily: mockProvider("none"),
    };
    const result = await runUnifiedDiscovery(baseDiscovery, baseMessage, providers);
    expect(result.satisfiedByCurated).toBe(true);
    expect(result.usedExternalProvider).toBe(false);
    expect(result.products.length).toBeGreaterThan(0);
    // All products should be under ₹20000
    for (const p of result.products) {
      expect(p.price).not.toBe("Price not verified");
    }
  });

  it("uses curated + external providers when both are available", async () => {
    const providers = {
      gemini: mockProvider("gemini", [{ title: "Gemini Phone", price: "₹15,000", vendor: "Gemini Store", url: "https://gemini.example.com/p1" }]),
      tavily: mockProvider("tavily"),
    };
    const result = await runUnifiedDiscovery(baseDiscovery, baseMessage, providers);
    expect(result.satisfiedByCurated).toBe(false);
    expect(result.usedExternalProvider).toBe(true);
    expect(result.providerResults.some((r) => r.provider === "gemini")).toBe(true);
    expect(result.providerResults.some((r) => r.provider === "tavily")).toBe(true);
  });

  it("uses external providers only when curated cannot cover (non-smartphone category)", async () => {
    const providers = {
      gemini: mockProvider("gemini", [{ title: "Laptop X", price: "₹50,000", vendor: "Tech Store", url: "https://example.com/laptop" }]),
      tavily: mockProvider("tavily"),
    };
    const nonPhoneDiscovery: Discovery = { ...baseDiscovery, category: "laptop", budget: "under ₹60000" };
    const result = await runUnifiedDiscovery(nonPhoneDiscovery, "laptop under 60000", providers);
    expect(result.satisfiedByCurated).toBe(false);
    expect(result.usedExternalProvider).toBe(true);
    expect(result.products.some((p) => p.title === "Laptop X")).toBe(true);
  });

  it("returns empty result when no providers are available", async () => {
    const providers = {
      gemini: mockProvider("none"),
      tavily: mockProvider("none"),
    };
    // Non-smartphone category with no external providers → curated doesn't apply
    const nonPhoneDiscovery: Discovery = { ...baseDiscovery, category: "laptop" };
    const result = await runUnifiedDiscovery(nonPhoneDiscovery, "laptop", providers);
    expect(result.products).toEqual([]);
    // No providers ran, so no errors to report — just empty results
    expect(result.providerResults).toEqual([]);
    expect(result.satisfiedByCurated).toBe(false);
  });
});

describe("runUnifiedDiscovery — budget filtering", () => {
  it("filters curated products to the specified budget tier", async () => {
    const providers = {
      gemini: mockProvider("none"),
      tavily: mockProvider("none"),
    };
    const result = await runUnifiedDiscovery({ ...baseDiscovery, budget: "under ₹10000" }, "phone under 10000", providers);
    expect(result.products.length).toBeGreaterThan(0);
    for (const p of result.products) {
      // Under ₹10k products should be present
      expect(p.price).toMatch(/^₹/);
      const priceNum = Number(p.price.replace(/[^\d.]/g, ""));
      expect(priceNum).toBeLessThanOrEqual(10000);
    }
  });

  it("returns empty when no products match strict budget", async () => {
    const providers = {
      gemini: mockProvider("none"),
      tavily: mockProvider("none"),
    };
    // ₹500 is below all curated products
    const result = await runUnifiedDiscovery({ ...baseDiscovery, budget: "under ₹500" }, "phone under 500", providers);
    expect(result.products).toEqual([]);
  });
});

describe("runUnifiedDiscovery — merge and dedupe", () => {
  it("deduplicates products by URL across providers", async () => {
    const sharedUrl = "https://flipkart.com/p/redmi-13c";
    const providers = {
      gemini: mockProvider("gemini", [{ title: "Redmi 13C", price: "₹9,245", vendor: "Flipkart", url: sharedUrl }]),
      tavily: mockProvider("tavily", [{ title: "Redmi 13C", price: "₹9,245", vendor: "Flipkart", url: sharedUrl }]),
    };
    const result = await runUnifiedDiscovery(baseDiscovery, baseMessage, providers);
    const urls = result.products.map((p) => p.url).filter(Boolean);
    expect([...new Set(urls)].length).toBe(urls.length);
  });

  it("deduplicates products by normalized name when no URL", async () => {
    const providers = {
      gemini: mockProvider("gemini", [{ title: "Redmi 13C", price: "₹9,245", vendor: "Flipkart" }]),
      tavily: mockProvider("tavily", [{ title: "Redmi 13C", price: "₹9,245", vendor: "Amazon" }]),
    };
    const result = await runUnifiedDiscovery(baseDiscovery, baseMessage, providers);
    const names = result.products.map((p) => p.title.toLowerCase());
    expect([...new Set(names)].length).toBe(names.length);
  });

  it("merges grounding sources from all providers", async () => {
    const providers = {
      gemini: mockProvider("gemini", [{ title: "Gemini Phone", price: "₹15,000", vendor: "Gemini", url: "https://gemini.example.com/p1" }]),
      tavily: mockProvider("tavily", [{ title: "Tavily Phone", price: "₹18,000", vendor: "Tavily", url: "https://tavily.example.com/p1" }]),
    };
    const result = await runUnifiedDiscovery(baseDiscovery, baseMessage, providers);
    const sourceUrls = result.grounding.map((s) => s.url);
    expect(sourceUrls).toContain("https://gemini.example.com/p1");
    expect(sourceUrls).toContain("https://tavily.example.com/p1");
  });
});

describe("runUnifiedDiscovery — failure handling", () => {
  it("continues when one provider fails", async () => {
    const providers = {
      gemini: mockFailingProvider("gemini"),
      tavily: mockProvider("tavily", [{ title: "Tavily Phone", price: "₹15,000", vendor: "Tavily" }]),
    };
    const result = await runUnifiedDiscovery(baseDiscovery, baseMessage, providers);
    // Tavily results should still be present
    expect(result.products.some((p) => p.title === "Tavily Phone")).toBe(true);
    // Gemini failure should be recorded
    expect(result.providerResults.some((r) => r.provider === "gemini" && r.error)).toBe(true);
  });

  it("returns empty when all providers fail", async () => {
    const providers = {
      gemini: mockFailingProvider("gemini"),
      tavily: mockFailingProvider("tavily"),
    };
    // Non-smartphone category so curated doesn't run; both external fail
    const nonPhoneDiscovery: Discovery = { ...baseDiscovery, category: "laptop", budget: "under ₹60000" };
    const result = await runUnifiedDiscovery(nonPhoneDiscovery, "laptop under 60000", providers);
    expect(result.products).toEqual([]);
    expect(result.providerResults.every((r) => r.error)).toBe(true);
  });

  it("records product counts per provider", async () => {
    const providers = {
      gemini: mockProvider("gemini", [
        { title: "Phone A", price: "₹10,000", vendor: "V1" },
        { title: "Phone B", price: "₹12,000", vendor: "V2" },
      ]),
      tavily: mockProvider("tavily", [{ title: "Phone C", price: "₹15,000", vendor: "V3" }]),
    };
    const result = await runUnifiedDiscovery(baseDiscovery, baseMessage, providers);
    const geminiResult = result.providerResults.find((r) => r.provider === "gemini");
    const tavilyResult = result.providerResults.find((r) => r.provider === "tavily");
    expect(geminiResult?.productCount).toBe(2);
    expect(tavilyResult?.productCount).toBe(1);
  });
});

describe("runUnifiedDiscovery — external provider integration", () => {
  it("includes Gemini grounded products in results", async () => {
    const providers = {
      gemini: mockProvider("gemini", [{ title: "Pixel 8a", price: "₹19,999", vendor: "Google Store", url: "https://store.google.com/pixel-8a" }]),
      tavily: mockProvider("none"),
    };
    const result = await runUnifiedDiscovery(baseDiscovery, baseMessage, providers);
    expect(result.products.some((p) => p.title === "Pixel 8a")).toBe(true);
  });

  it("includes Tavily products in results", async () => {
    const providers = {
      gemini: mockProvider("none"),
      tavily: mockProvider("tavily", [{ title: "OnePlus Nord", price: "₹14,999", vendor: "OnePlus", url: "https://oneplus.in/nord" }]),
    };
    const result = await runUnifiedDiscovery(baseDiscovery, baseMessage, providers);
    expect(result.products.some((p) => p.title === "OnePlus Nord")).toBe(true);
  });
});

describe("createDefaultProviders", () => {
  it("returns provider objects with correct kinds", () => {
    // We can't control env in test, but verify the factory returns objects
    const providers = createDefaultProviders();
    expect(providers.gemini).toHaveProperty("kind");
    expect(providers.gemini).toHaveProperty("search");
    expect(providers.tavily).toHaveProperty("kind");
    expect(providers.tavily).toHaveProperty("search");
  });
});
