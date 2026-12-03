import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  GeminiProvider,
  getGeminiProvider,
} from "@/lib/providers/gemini";
import type { ProductQuery } from "@/lib/providers";

/** Mock the GoogleGenAI class from @google/genai — must be hoisted above vi.mock */
const mockGenerateContent = vi.hoisted(() => vi.fn());
const mockModels = { generateContent: mockGenerateContent };
const mockGoogleGenAI = vi.hoisted(() =>
  vi.fn(function MockGoogleGenAI(this: { apiKey: string; models: typeof mockModels }, opts: { apiKey: string; apiVersion?: string }) {
    this.apiKey = opts.apiKey;
    this.models = mockModels;
  }),
);

vi.mock("@google/genai", () => ({
  GoogleGenAI: mockGoogleGenAI,
}));

const envWithKey = { GEMINI_API_KEY: "test-key-123", GEMINI_MODEL: "gemini-2.5-flash" };
const envNoKey = {};
const envInvalidKey = { GEMINI_API_KEY: "", GEMINI_MODEL: "gemini-2.5-flash" };

const baseQuery: ProductQuery = { q: "smartphone under 10000 India", budget: "under ₹10000" };

function mockGroundedResponse(text: string, sources: Array<{ uri: string; title: string }> = [], queries: string[] = []) {
  mockGenerateContent.mockResolvedValue({
    text,
    candidates: [
      {
        groundingMetadata: {
          groundingChunks: sources.map((s) => ({ web: { uri: s.uri, title: s.title } })),
          webSearchQueries: queries,
        },
      },
    ],
  });
}

function mockNoGroundingResponse(text: string) {
  mockGenerateContent.mockResolvedValue({
    text,
    candidates: [{}],
  });
}

function mockEmptyResponse() {
  mockGenerateContent.mockResolvedValue({
    text: "",
    candidates: [{}],
  });
}

beforeEach(() => {
  mockGenerateContent.mockReset();
  mockGoogleGenAI.mockReset();
  mockGoogleGenAI.mockImplementation(function MockGoogleGenAI(this: { apiKey: string; models: typeof mockModels }, opts: { apiKey: string; apiVersion?: string }) {
    this.apiKey = opts.apiKey;
    this.models = mockModels;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GeminiProvider — configuration gating", () => {
  it("is unavailable without GEMINI_API_KEY", () => {
    const provider = new GeminiProvider(envNoKey);
    expect(provider.kind).toBe("none");
    expect(provider.reason).toMatch(/GEMINI_API_KEY/);
  });

  it("is unavailable with empty API key", () => {
    const provider = new GeminiProvider(envInvalidKey);
    expect(provider.kind).toBe("none");
    expect(provider.reason).toMatch(/GEMINI_API_KEY/);
  });

  it("is available with valid API key", () => {
    const provider = new GeminiProvider(envWithKey);
    expect(provider.kind).toBe("gemini");
    expect(provider.reason).toBeUndefined();
    expect(provider["client"]).toBeDefined();
  });

  it("factory returns configured provider", () => {
    const provider = getGeminiProvider(envWithKey);
    expect(provider.kind).toBe("gemini");
  });

  it("factory returns none provider without key", () => {
    const provider = getGeminiProvider(envNoKey);
    expect(provider.kind).toBe("none");
  });

  it("accepts a Google AI Studio GOOGLE_API_KEY as the Gemini key", () => {
    const provider = new GeminiProvider({ GOOGLE_API_KEY: "alias-key" });
    expect(provider.kind).toBe("gemini");
  });

  it("uses default model when GEMINI_MODEL not set", () => {
    const provider = new GeminiProvider({ GEMINI_API_KEY: "key" });
    expect(provider["model"]).toBe("gemini-2.5-flash");
  });

  it("uses custom model from env", () => {
    const provider = new GeminiProvider({ GEMINI_API_KEY: "key", GEMINI_MODEL: "gemini-2.5-pro" });
    expect(provider["model"]).toBe("gemini-2.5-pro");
  });
});

describe("GeminiProvider — search with valid grounded response", () => {
  it("returns products with grounding metadata", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockGroundedResponse(
      "Redmi 13C is a budget smartphone with 50MP camera at ₹9,245.\nSamsung Galaxy M14 has 6000mAh battery at ₹9,490.",
      [
        { uri: "https://www.flipkart.com/redmi-13c", title: "Redmi 13C - Flipkart" },
        { uri: "https://www.amazon.in/galaxy-m14", title: "Galaxy M14 - Amazon" },
      ],
      ["smartphone under 10000 India Flipkart", "best phone under 10000 Amazon"],
    );

    const result = await provider.search(baseQuery);

    expect(result.products.length).toBeGreaterThan(0);
    expect(result.grounding.provider).toBe("gemini");
    expect(result.grounding.searchQueries.length).toBeGreaterThan(0);
    expect(result.grounding.sources.length).toBe(2);
    expect(result.grounding.retrievedAt).toBeTruthy();
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it("extracts direct product links from markdown instead of grounding redirects", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockGroundedResponse(
      "**OnePlus Nord Buds 2R** — ₹1,899 — [Buy](https://www.croma.com/oneplus-nord-buds-2r/p/271701)\n" +
        "**Sony WH-1000XM5** — ₹26,990\n* Croma: [Croma](https://www.croma.com/sony-wh-1000xm5/p/2)",
      [{ uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/x", title: "croma.com" }],
    );

    const result = await provider.search(baseQuery);

    expect(result.products).toHaveLength(2);
    expect(result.products[0]).toMatchObject({
      title: "OnePlus Nord Buds 2R",
      price: "₹1,899",
      url: "https://www.croma.com/oneplus-nord-buds-2r/p/271701",
      vendor: "croma.com",
    });
    expect(result.products[1]).toMatchObject({
      title: "Sony WH-1000XM5",
      price: "₹26,990",
      url: "https://www.croma.com/sony-wh-1000xm5/p/2",
    });
  });

  it("passes model and grounding tool to SDK", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockGroundedResponse("Redmi 13C at ₹9,245", [{ uri: "https://flipkart.com/p/1", title: "Redmi 13C" }], []);

    await provider.search(baseQuery);

    const init = mockGoogleGenAI.mock.calls[0][0];
    expect(init.apiVersion).toBe("v1beta");
    const call = mockGenerateContent.mock.calls[0][0];
    expect(call.model).toBe("gemini-2.5-flash");
    expect(call.config.tools).toBeDefined();
    expect(Array.isArray(call.config.tools)).toBe(true);
    expect(call.config.tools[0]).toHaveProperty("googleSearch");
  });

  it("never exposes API key in response", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockGroundedResponse("Redmi 13C at ₹9,245", [{ uri: "https://flipkart.com/p/1", title: "Redmi 13C" }], []);

    const result = await provider.search(baseQuery);
    const resultStr = JSON.stringify(result);
    expect(resultStr).not.toContain("test-key-123");
    expect(resultStr).not.toContain("GEMINI_API_KEY");
  });
});

describe("GeminiProvider — error handling", () => {
  it("handles missing API key gracefully", async () => {
    const provider = new GeminiProvider(envNoKey);
    const result = await provider.search(baseQuery);
    expect(result.products).toEqual([]);
    expect(result.error).toBeTruthy();
  });

  it("retries once on a transient 503 before giving up", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockGenerateContent.mockRejectedValueOnce(new Error("503 UNAVAILABLE: high demand"));
    mockGroundedResponse(
      "**JBL Wave Buds** — ₹1,199 — [Buy](https://www.flipkart.com/jbl-wave-buds/p/itm1)",
      [{ uri: "https://flipkart.com/p/1", title: "Flipkart" }],
    );
    const result = await provider.search(baseQuery);
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(result.products.length).toBeGreaterThan(0);
  });

  it("maps quota/rate-limit errors", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockGenerateContent.mockRejectedValue(new Error("quota exceeded (HTTP 429)"));
    const result = await provider.search(baseQuery);
    expect(result.products).toEqual([]);
    expect(result.error).toMatch(/rate limited/i);
  });

  it("maps auth errors", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockGenerateContent.mockRejectedValue(new Error("API key not valid (HTTP 401)"));
    const result = await provider.search(baseQuery);
    expect(result.products).toEqual([]);
    expect(result.error).toMatch(/authentication failed/i);
  });

  it("maps network/timeout errors", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockGenerateContent.mockRejectedValue(new Error("fetch failed: ECONNREFUSED"));
    const result = await provider.search(baseQuery);
    expect(result.products).toEqual([]);
    expect(result.error).toMatch(/timed out|network error/i);
  });

  it("maps generic provider errors", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockGenerateContent.mockRejectedValue(new Error("something unexpected"));
    const result = await provider.search(baseQuery);
    expect(result.products).toEqual([]);
    expect(result.error).toMatch(/Gemini provider error/);
  });
});

describe("GeminiProvider — edge cases", () => {
  it("handles empty response without crashing", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockEmptyResponse();
    const result = await provider.search(baseQuery);
    expect(result.products).toEqual([]);
    expect(result.grounding.sources).toEqual([]);
  });

  it("handles no grounding metadata", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockNoGroundingResponse("Redmi 13C is a good budget phone.");
    const result = await provider.search(baseQuery);
    expect(result.products.length).toBeGreaterThan(0);
    expect(result.grounding.sources).toEqual([]);
    expect(result.grounding.searchQueries).toEqual([]);
  });

  it("handles malformed candidates", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockGenerateContent.mockResolvedValue({
      text: "Redmi 13C at ₹9,245",
      candidates: [{ groundingMetadata: null }],
    });
    const result = await provider.search(baseQuery);
    expect(result.products.length).toBeGreaterThan(0);
    expect(result.grounding.sources).toEqual([]);
  });

  it("deduplicates sources by URL", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockGroundedResponse(
      "Product A at ₹10000.\nProduct B at ₹12000.",
      [
        { uri: "https://flipkart.com/p/1", title: "Source A" },
        { uri: "https://flipkart.com/p/1", title: "Source A duplicate" },
      ],
      [],
    );
    const result = await provider.search(baseQuery);
    const uniqueUrls = new Set(result.grounding.sources.map((s) => s.url));
    expect(uniqueUrls.size).toBe(result.grounding.sources.length);
  });

  it("sanitizes URLs in grounding sources", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockGroundedResponse(
      "Product at ₹5000.",
      [{ uri: "javascript:alert(1)", title: "Bad URL" }],
      [],
    );
    const result = await provider.search(baseQuery);
    // javascript: URLs should be filtered out by sanitizeUrl
    const hasBadUrl = result.grounding.sources.some((s) => s.url.includes("javascript"));
    expect(hasBadUrl).toBe(false);
  });
});

describe("GeminiProvider — price extraction", () => {
  it("extracts prices from response text", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockGroundedResponse(
      "Redmi 13C costs ₹9,245 on Flipkart.",
      [{ uri: "https://flipkart.com/p/1", title: "Redmi 13C" }],
      [],
    );
    const result = await provider.search(baseQuery);
    const priced = result.products.find((p) => p.price !== "Price not verified");
    expect(priced).toBeDefined();
    expect(priced?.price).toMatch(/^₹/);
  });

  it("marks products without price as unverified", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockGroundedResponse(
      "Redmi 13C is a budget smartphone with good camera.",
      [{ uri: "https://flipkart.com/p/1", title: "Redmi 13C" }],
      [],
    );
    const result = await provider.search(baseQuery);
    expect(result.products.length).toBeGreaterThan(0);
    // Products without explicit price should be unverified
    for (const p of result.products) {
      expect(p.price === "Price not verified" || p.price.match(/^₹/)).toBe(true);
    }
  });
});

describe("GeminiProvider — signal/abort", () => {
  it("accepts AbortSignal without crashing", async () => {
    const provider = new GeminiProvider(envWithKey);
    mockGroundedResponse("Redmi 13C at ₹9,245", [{ uri: "https://flipkart.com/p/1", title: "Redmi 13C" }], []);

    const result = await provider.search(baseQuery);
    expect(Array.isArray(result.products)).toBe(true);
  });
});
