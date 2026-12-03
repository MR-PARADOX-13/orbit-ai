import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  resolvePriceState,
  parsePriceInr,
  formatPriceInr,
  extractVariantFromSpecs,
  verifyPriceFromPage,
  getCachedPricePoint,
  setCachedPricePoint,
  invalidateCachedPrice,
  snapshotToObservation,
  type PriceObservation,
  PRICE_CACHE_TTL_MS,
  RECENTLY_OBSERVED_MS,
} from "@/lib/products/price-intelligence";
import type { PriceSnapshot } from "@/lib/products/curated-types";

const obs = (overrides: Partial<PriceObservation> = {}): PriceObservation => ({
  amount: 9245,
  currency: "INR",
  source: "https://www.flipkart.com/p/1",
  sourceTier: "retailer",
  productVariant: "128GB 4GB",
  observedAt: new Date().toISOString(),
  verified: true,
  ...overrides,
});

describe("price intelligence — parsePriceInr", () => {
  it("parses plain INR amount", () => {
    expect(parsePriceInr("₹9,245")).toBe(9245);
    expect(parsePriceInr("9245")).toBe(9245);
  });

  it("parses with k suffix", () => {
    expect(parsePriceInr("₹9.9k")).toBe(9900);
    expect(parsePriceInr("10k")).toBe(10000);
  });

  it("parses with lakh suffix", () => {
    expect(parsePriceInr("₹1.5 lakh")).toBe(150000);
    expect(parsePriceInr("2L")).toBe(200000);
  });

  it("returns null for invalid input", () => {
    expect(parsePriceInr(null)).toBeNull();
    expect(parsePriceInr("")).toBeNull();
    expect(parsePriceInr("free")).toBeNull();
  });
});

describe("price intelligence — formatPriceInr", () => {
  it("formats amount as INR", () => {
    expect(formatPriceInr(9245)).toBe("₹9,245");
    expect(formatPriceInr(10000)).toBe("₹10,000");
  });

  it("returns null for null", () => {
    expect(formatPriceInr(null)).toBeNull();
  });
});

describe("price intelligence — extractVariantFromSpecs", () => {
  it("combines RAM and storage", () => {
    expect(
      extractVariantFromSpecs([
        { key: "RAM", value: "4 GB" },
        { key: "Storage", value: "128 GB" },
      ]),
    ).toBe("128 GB 4 GB");
  });

  it("handles single spec", () => {
    expect(
      extractVariantFromSpecs([{ key: "RAM", value: "8 GB" }]),
    ).toBe("8 GB");
  });

  it("returns null when no specs", () => {
    expect(extractVariantFromSpecs([])).toBeNull();
  });
});

describe("price intelligence — resolvePriceState", () => {
  it("returns VERIFIED for recent verified observation", () => {
    const result = resolvePriceState("128GB 4GB", [obs({ verified: true })]);
    expect(result.state).toBe("verified");
    expect(result.amount).toBe(9245);
    expect(result.message).toContain("verified");
  });

  it("returns CONFLICTING for disagreeing verified prices", () => {
    const result = resolvePriceState("128GB 4GB", [
      obs({ verified: true, amount: 9245, source: "https://www.flipkart.com/p/1" }),
      obs({ verified: true, amount: 9999, source: "https://www.amazon.in/p/1" }),
    ]);
    expect(result.state).toBe("conflicting");
    expect(result.message).toContain("disagree");
  });

  it("returns STALE for old verified observation", () => {
    const oldDate = new Date(Date.now() - 40 * 60 * 60 * 1000).toISOString(); // 40 hours ago
    const result = resolvePriceState("128GB 4GB", [
      obs({ verified: true, observedAt: oldDate }),
    ]);
    expect(result.state).toBe("stale");
    expect(result.message).toContain("may have changed");
  });

  it("returns RECENTLY_OBSERVED for recent unverified observation", () => {
    const result = resolvePriceState("128GB 4GB", [
      obs({ verified: false, sourceTier: "snippet" }),
    ]);
    expect(result.state).toBe("recently_observed");
    expect(result.message).toContain("not independently verified");
  });

  it("returns UNKNOWN for no observations", () => {
    const result = resolvePriceState("128GB 4GB", []);
    expect(result.state).toBe("unknown");
    expect(result.amount).toBeNull();
    expect(result.message).toBe("Price not verified");
  });

  it("tracks cache expiry", () => {
    const result = resolvePriceState("128GB 4GB", [obs({ verified: true })]);
    expect(result.cacheExpiryAt).toBeTruthy();
    expect(new Date(result.cacheExpiryAt!).getTime()).toBeGreaterThan(Date.now());
  });

  it("groups observations by variant", () => {
    const result = resolvePriceState("128GB 4GB", [
      obs({ verified: true, productVariant: "128GB 4GB" }),
      obs({ verified: true, productVariant: "128GB 8GB", amount: 10999 }),
    ]);
    expect(result.variant).toBe("128GB 4GB");
    expect(result.observations).toHaveLength(2);
  });
});

describe("price intelligence — verifyPriceFromPage", () => {
  it("returns null when fetchProductData returns undefined", async () => {
    const fetchMock = vi.fn(async () => undefined);
    vi.stubGlobal("fetch", fetchMock);
    try {
      const result = await verifyPriceFromPage("https://example.com/p/1", "128GB 4GB");
      expect(result).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns null when extracted price is null", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      headers: { get: () => "text/html" },
      text: async () => "<html></html>",
      url: "https://example.com/p/1",
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const result = await verifyPriceFromPage("https://example.com/p/1", "128GB 4GB");
      expect(result).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns PriceObservation when page has price", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      headers: { get: () => "text/html" },
      text: async () => `<html><script type="application/ld+json">
        {"@type":"Product","offers":{"@type":"Offer","price":"12999","priceCurrency":"INR"}}
        </script></html>`,
      url: "https://www.flipkart.com/p/1",
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const result = await verifyPriceFromPage("https://www.flipkart.com/p/1", "128GB 4GB");
      expect(result).toBeDefined();
      expect(result?.amount).toBe(12999);
      expect(result?.verified).toBe(true);
      expect(result?.sourceTier).toBe("retailer");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("price intelligence — cache operations", () => {
  beforeEach(() => {
    // Clear cache between tests
    // Note: priceCache.clear() is not exported, so we rely on TTL
  });

  it("setCachedPricePoint stores without throwing", () => {
    expect(() =>
      setCachedPricePoint("128GB 4GB", "₹9,245", "https://example.com/p/1", "verified"),
    ).not.toThrow();
  });

  it("getCachedPricePoint returns undefined for unset variant", () => {
    expect(getCachedPricePoint("nonexistent-variant")).toBeUndefined();
  });

  it("invalidateCachedPrice does not throw", () => {
    expect(() => invalidateCachedPrice("128GB 4GB")).not.toThrow();
  });
});

describe("price intelligence — snapshotToObservation", () => {
  it("converts snapshot with price", () => {
    const snapshot: PriceSnapshot = {
      price: "₹9,245",
      veracity: "verified",
      source: "https://www.flipkart.com/p/1",
      observedAt: new Date().toISOString(),
      sourceType: "live",
    };
    const result = snapshotToObservation(snapshot, "128GB 4GB");
    expect(result).toBeDefined();
    expect(result?.amount).toBe(9245);
    expect(result?.verified).toBe(true);
  });

  it("returns null for null price", () => {
    const snapshot: PriceSnapshot = {
      price: null,
      veracity: "unavailable",
      source: null,
      observedAt: new Date().toISOString(),
      sourceType: "curated",
    };
    expect(snapshotToObservation(snapshot, "128GB 4GB")).toBeNull();
  });
});

describe("price intelligence — constants", () => {
  it("PRICE_CACHE_TTL_MS is 30 minutes", () => {
    expect(PRICE_CACHE_TTL_MS).toBe(30 * 60 * 1000);
  });

  it("RECENTLY_OBSERVED_MS is 24 hours", () => {
    expect(RECENTLY_OBSERVED_MS).toBe(24 * 60 * 60 * 1000);
  });
});
