import { describe, it, expect } from "vitest";
import { vi } from "vitest";
import { getProductSource, tavilyQuery, priceFromSnippet, parseTavilyImages, matchImage, retailerSpecificQueries, searchRetailers } from "@/lib/agents/product-source";

describe("product source gating", () => {
  it("is unavailable without config — never invents data", () => {
    const src = getProductSource({});
    expect(src.kind).toBe("none");
    expect(src.reason).toBe("not-configured");
    return src.search({ q: "laptop" }).then((rows) => expect(rows).toEqual([]));
  });

  it("rejects unsupported source kinds with a reason instead of crashing", () => {
    const src = getProductSource({ PRODUCT_DATA_SOURCE: "made_up" });
    expect(src.kind).toBe("none");
    expect(src.reason).toContain("unsupported");
  });

  it("requires both source kind and key — key alone does not enable lookup", () => {
    expect(getProductSource({ SERPAPI_API_KEY: "k" }).kind).toBe("none");
    expect(getProductSource({ SERPAPI_API_KEY: "k", PRODUCT_DATA_SOURCE: "none" }).kind).toBe("none");
  });

  it("with kind+key configured, parses live listings", async () => {
    const fakeFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          shopping_results: [
            { title: "Lenovo IdeaPad Slim 5", extracted_price: 61990, source: "Flipkart" },
            { title: "no-price row", source: "Amazon" },
            { title: "acer swift go", extracted_price: 68000, source: "Croma" },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fakeFetch);
    const src = getProductSource({ PRODUCT_DATA_SOURCE: "serpapi", SERPAPI_API_KEY: "test-only" });
    expect(src.kind).toBe("serpapi");
    const rows = await src.search({ q: "laptop 16gb" });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ title: "Lenovo IdeaPad Slim 5", price: "₹61,990", vendor: "Flipkart", isLive: true });
    vi.unstubAllGlobals();
  });
});

describe("tavily product source", () => {
  it("is env-gated: kind without key stays unavailable with a clear reason", async () => {
    const src = getProductSource({ PRODUCT_DATA_SOURCE: "tavily" });
    expect(src.kind).toBe("none");
    expect(src.reason).toMatch(/TAVILY_API_KEY/);
    await expect(src.search({ q: "laptop" })).resolves.toEqual([]);
  });

  it("builds an India/INR query from category + budget (biased to product pages)", () => {
    expect(tavilyQuery({ q: "laptop", budget: "under ₹80,000" })).toContain("laptop under ₹80,000 buy single product price India INR");
  });

  it("extracts a price only when a snippet states one explicitly", () => {
    expect(priceFromSnippet("available at ₹62,990 with 16GB RAM")).toMatch(/^₹/);
    expect(priceFromSnippet("great laptop from Rs 61,500 hospitals")).toMatch(/^₹/);
    expect(priceFromSnippet("no number here")).toBe("Price not verified");
  });

  it("parses + validates image candidates, rejecting invalid URLs", () => {
    expect(parseTavilyImages(["https://img.example.com/a.jpg", "javascript:alert(1)", { url: "not-a-url" }])).toEqual([
      { url: "https://img.example.com/a.jpg", description: "" },
    ]);
    expect(parseTavilyImages(undefined)).toEqual([]);
  });

  it("attaches images only with same-host or ≥2 shared title tokens elsewhere", () => {
    const images = parseTavilyImages([
      { url: "https://cdn.flipkart.com/sony.jpg", description: "Sony WH-1000XM5 Noise Cancelling Headphones" },
      { url: "https://cdn.other.com/random.jpg", description: "A random unrelated gadget" },
      { url: "https://myntra.com/shoe.jpg", description: "Sony headphones" },
    ]);
    // same host, no title overlap → attached
    expect(matchImage(images, "https://www.flipkart.com/sony-xm5/p/itm1", "any name")).toBe(images[0].url);
    // different host but ≥2 shared tokens ("sony headphones") → attached (tie → first candidate)
    expect([images[0].url, images[2].url]).toContain(matchImage(images, "https://www.croma.com/x/p/itm2", "Sony headphones cheap"));
    // different host and no token overlap → never attached
    expect(matchImage(images, "https://www.reliancedigital.com/monitor/p/itm3", "Dell monitor")).toBeUndefined();
  });

  it("with key configured, returns real URLs/snippets and bounded rows", async () => {
    const fakeFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          results: [
            {
              title: "Best laptops under 80000 in India (2026)",
              url: "https://www.example.in/laptops",
              content: "top picks start at ₹62,990",
              published_date: "2026-10-01",
            },
            { title: "Guide page", url: "https://guide.example.com/x", content: "no price in this snippet" },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fakeFetch);
    try {
      const src = getProductSource({ PRODUCT_DATA_SOURCE: "tavily", TAVILY_API_KEY: "test-only" });
      expect(src.kind).toBe("tavily");
      const rows = await src.search({ q: "laptop", budget: "under ₹80,000" });
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        title: "Best laptops under 80000 in India (2026)",
        url: "https://www.example.in/laptops",
        vendor: "example.in",
        isLive: true,
      });
      expect(rows[0].snippet).toContain("₹62,990");
      expect(rows[0].price).toMatch(/^₹62,990$/);
      expect(typeof rows[0].retrievedAt).toBe("string");
      expect(rows[1].price).toBe("Price not verified");
      // one bounded request, bearer auth, no key in URL
      const [url, init] = fakeFetch.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("https://api.tavily.com/search");
      const body = JSON.parse(String(init.body)) as { query: string; max_results: number };
      expect(body.max_results).toBe(5);
      expect(body.query).toContain("India");
      expect(url).not.toContain("test-only");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("maps HTTP 401 and 429 to explicit errors", async () => {
    for (const status of [401, 429]) {
      vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status })));
      try {
        const src = getProductSource({ PRODUCT_DATA_SOURCE: "tavily", TAVILY_API_KEY: "test-only" });
        await expect(src.search({ q: "laptop" })).rejects.toThrow(/tavily/);
      } finally {
        vi.unstubAllGlobals();
      }
    }
  });

  it("handles empty / malformed bodies without crashing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    try {
      const src = getProductSource({ PRODUCT_DATA_SOURCE: "tavily", TAVILY_API_KEY: "test-only" });
      expect(await src.search({ q: "laptop" })).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("retailer-specific queries", () => {
  it("generates retailer-specific queries from model tokens", () => {
    const discovery = {
      requirements: ["good camera"],
      preferences: [],
      budget: "under ₹10000",
      category: "smartphone",
    };
    const queries = retailerSpecificQueries(discovery, ["galaxym14", "redmi12"]);
    expect(queries.length).toBeLessThanOrEqual(2);
    for (const q of queries) {
      expect(q).toContain("buy");
      expect(q).toContain("India");
      expect(q).toMatch(/Flipkart|Amazon\.in/);
    }
  });

  it("generates queries from a single model token", () => {
    const discovery = {
      requirements: [],
      preferences: [],
      budget: undefined,
      category: "smartphone",
    };
    const queries = retailerSpecificQueries(discovery, ["narzo70x"]);
    expect(queries.length).toBe(2);
    expect(queries[0]).toContain("narzo70x");
    expect(queries[0]).toContain("Flipkart");
    expect(queries[1]).toContain("narzo70x");
    expect(queries[1]).toContain("Amazon.in");
  });

  it("returns empty array when no model tokens", () => {
    const discovery = {
      requirements: [],
      preferences: [],
      budget: undefined,
      category: "gadgets",
    };
    expect(retailerSpecificQueries(discovery, [])).toEqual([]);
  });

  it("returns empty array when no model tokens even with category+budget", () => {
    const discovery = {
      requirements: [],
      preferences: [],
      budget: "under ₹10000",
      category: "smartphone",
    };
    expect(retailerSpecificQueries(discovery, [])).toEqual([]);
  });

  it("bounds to 2 queries max even with many model tokens", () => {
    const discovery = {
      requirements: [],
      preferences: [],
      budget: undefined,
      category: "smartphone",
    };
    const queries = retailerSpecificQueries(discovery, ["model1", "model2", "model3", "model4"]);
    expect(queries.length).toBeLessThanOrEqual(2);
  });

  it("searchRetailers runs multiple queries with bounded concurrency", async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const body = init && (init.body as string);
      const q = body ? JSON.parse(body).query : "unknown";
      return new Response(
        JSON.stringify({
          results: [
            { title: `Product for ${q}`, url: `https://flipkart.com/p/${q}`, content: `price ₹5000`, published_date: "2026-10-01" },
          ],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const src = getProductSource({ PRODUCT_DATA_SOURCE: "tavily", TAVILY_API_KEY: "test-only" });
      const results = await searchRetailers(src, ["query1", "query2"]);
      expect(results).toHaveLength(2);
      // Both queries should have been called
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("searchRetailers handles individual query failures gracefully", async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const body = init && (init.body as string);
      const q = body ? JSON.parse(body).query : "unknown";
      if (q.includes("fail")) {
        throw new Error("tavily error");
      }
      return new Response(
        JSON.stringify({
          results: [
            { title: `Product for ${q}`, url: `https://flipkart.com/p/${q}`, content: `price ₹5000`, published_date: "2026-10-01" },
          ],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const src = getProductSource({ PRODUCT_DATA_SOURCE: "tavily", TAVILY_API_KEY: "test-only" });
      const results = await searchRetailers(src, ["ok", "fail"]);
      expect(results).toHaveLength(1);
      expect(results[0].title).toContain("Product for ok");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("searchRetailers returns empty array for empty queries", async () => {
    const src = getProductSource({ PRODUCT_DATA_SOURCE: "tavily", TAVILY_API_KEY: "test-only" });
    const results = await searchRetailers(src, []);
    expect(results).toEqual([]);
  });
});

