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
            { title: "Lenovo IdeaPad Slim 5", extracted_price: 61990, source: "Flipkart", link: "https://www.flipkart.com/lenovo-ideapad-slim-5/p/itm123" },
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
    expect(rows[0]).toEqual({ title: "Lenovo IdeaPad Slim 5", price: "₹61,990", vendor: "Flipkart", isLive: true, url: "https://www.flipkart.com/lenovo-ideapad-slim-5/p/itm123" });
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
    // EMI/monthly instalments are not the product price.
    expect(priceFromSnippet("Apple iPhone 15 ₹299/month EMI")).toBe("Price not verified");
    expect(priceFromSnippet("EMI from ₹2,999/month, price ₹69,999")).toBe("₹69,999");
    // Marketplace fees/extras are skipped in favour of the stated price.
    expect(priceFromSnippet("iPhone 15 | 2,50,205 +₹299 Protect Promise Fee Buy at ₹64,999 Apply offers")).toBe("₹64,999");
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
    const fakePostJson = vi.fn(async () =>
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
    vi.stubGlobal("postJsonIPv4", fakePostJson);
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
      const call = fakePostJson.mock.calls[0] as unknown as [string, { query: string; max_results: number }, Record<string, string>];
      const [url, body] = call;
      expect(url).toBe("https://api.tavily.com/search");
      expect(body.max_results).toBe(5);
      expect(body.query).toContain("India");
      const headers = call[2];
      expect(headers.Authorization).toContain("Bearer");
      expect(url).not.toContain("test-only");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("maps HTTP 401 and 429 to explicit errors", async () => {
    for (const status of [401, 429]) {
      vi.stubGlobal("postJsonIPv4", vi.fn(async () => new Response("{}", { status })));
      try {
        const src = getProductSource({ PRODUCT_DATA_SOURCE: "tavily", TAVILY_API_KEY: "test-only" });
        await expect(src.search({ q: "laptop" })).rejects.toThrow(/tavily/);
      } finally {
        vi.unstubAllGlobals();
      }
    }
  });

  it("handles empty / malformed bodies without crashing", async () => {
    vi.stubGlobal("postJsonIPv4", vi.fn(async () => new Response("{}", { status: 200 })));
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
    const postMock = vi.fn(async (_url: string, body: unknown, _headers: Record<string, string>, _signal?: AbortSignal) => {
      const q = body && typeof body === "object" ? String((body as { query?: string }).query ?? "") : "unknown";
      return new Response(
        JSON.stringify({
          results: [
            { title: `Product for ${q}`, url: `https://flipkart.com/p/${q}`, content: `price ₹5000`, published_date: "2026-10-01" },
          ],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("postJsonIPv4", postMock);
    try {
      const src = getProductSource({ PRODUCT_DATA_SOURCE: "tavily", TAVILY_API_KEY: "test-only" });
      const results = await searchRetailers(src, ["query1", "query2"]);
      expect(results).toHaveLength(2);
      // Both queries should have been called
      expect(postMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("searchRetailers handles individual query failures gracefully", async () => {
    const postMock = vi.fn(async (_url: string, body: unknown, _headers: Record<string, string>, _signal?: AbortSignal) => {
      const q = body && typeof body === "object" ? String((body as { query?: string }).query ?? "") : "unknown";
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
    vi.stubGlobal("postJsonIPv4", postMock);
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


describe("google custom search product source", () => {
  const env = {
    PRODUCT_DATA_SOURCE: "googlecse",
    GOOGLE_API_KEY: "test-google-key",
    GOOGLE_CSE_ID: "test-cx",
  };

  it("is env-gated on both the search engine id and key", () => {
    expect(getProductSource({ PRODUCT_DATA_SOURCE: "googlecse", GOOGLE_API_KEY: "k" }).kind).toBe("none");
    expect(getProductSource({ PRODUCT_DATA_SOURCE: "googlecse", GOOGLE_CSE_ID: "cx" }).kind).toBe("none");
    expect(getProductSource(env).kind).toBe("googlecse");
  });

  it("returns real product-page links with INR offer prices and images", async () => {
    const fakeFetch = vi.fn(async (_url: string) =>
      new Response(
        JSON.stringify({
          items: [
            {
              title: "Sony WH-1000XM5 Wireless Headphones",
              link: "https://www.flipkart.com/sony-wh-1000xm5/p/itm123",
              snippet: "Buy at ₹26,990 with bank offer",
              pagemap: {
                offer: [{ price: "26990.00", pricecurrency: "INR" }],
                cse_image: [{ src: "https://rukminim2.flixcart.com/image/headphones.jpg" }],
              },
            },
            {
              title: "Sony WH-1000XM5 review",
              link: "https://www.91mobiles.com/sony-wh-1000xm5-price-in-india",
              snippet: "Price ₹27,490 in India",
            },
            { title: "row without a link" },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fakeFetch);
    const rows = await getProductSource(env).search({ q: "Sony WH-1000XM5", budget: "under ₹30,000" });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      title: "Sony WH-1000XM5 Wireless Headphones",
      url: "https://www.flipkart.com/sony-wh-1000xm5/p/itm123",
      price: "₹26,990",
      vendor: "flipkart.com",
      isLive: true,
      imageUrl: "https://rukminim2.flixcart.com/image/headphones.jpg",
    });
    expect(rows[1]?.url).toContain("91mobiles.com");
    expect(rows[1]?.price).toBe("₹27,490");
    const calledUrl = String(fakeFetch.mock.calls[0]?.[0] ?? "");
    expect(calledUrl).toContain("customsearch/v1");
    expect(calledUrl).toContain("cx=test-cx");
  });

  it("rejects provider errors without inventing rows", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 403 })));
    await expect(getProductSource(env).search({ q: "earbuds" })).rejects.toThrow(/auth\/config rejected/);
    vi.unstubAllGlobals();
  });
});
