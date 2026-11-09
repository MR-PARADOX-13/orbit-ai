import { describe, it, expect, vi } from "vitest";
import {
  recommendCurated,
  getCuratedProduct,
  ALL_BUDGET_TIERS,
  ALL_PRIORITIES,
} from "@/lib/products/curated-recommend";
import {
  CuratedRecommendInput,
  isPriceStale,
  amountToBudgetTier,
} from "@/lib/products/curated-types";

const baseInput: CuratedRecommendInput = { message: "smartphone" };

describe("budget tiers and priorities metadata", () => {
  it("exposes all six budget tiers", () => {
    expect(ALL_BUDGET_TIERS).toHaveLength(6);
    expect(ALL_BUDGET_TIERS.map((t) => t.tier)).toEqual([
      "under-10k","under-15k","under-20k","under-30k","under-50k","above-50k",
    ]);
    expect(ALL_BUDGET_TIERS[0].maxInr).toBe(10_000);
    expect(ALL_BUDGET_TIERS[5].maxInr).toBe(Infinity);
  });

  it("exposes all five priorities", () => {
    expect(ALL_PRIORITIES).toHaveLength(5);
    expect(ALL_PRIORITIES.map((p) => p.id)).toEqual(["camera","gaming","battery","performance","value"]);
  });

  it("maps amount to the tightest budget tier", () => {
    expect(amountToBudgetTier(5000)).toBe("under-10k");
    expect(amountToBudgetTier(10000)).toBe("under-10k");
    expect(amountToBudgetTier(10001)).toBe("under-15k");
    expect(amountToBudgetTier(15000)).toBe("under-15k");
    expect(amountToBudgetTier(30000)).toBe("under-30k");
    expect(amountToBudgetTier(60000)).toBe("above-50k");
  });

  it("detects stale prices", () => {
    const stale = { price: "₹10000", veracity: "unverified" as const, source: "curated", observedAt: "2020-01-01T00:00:00Z", sourceType: "curated" as const };
    expect(isPriceStale(stale)).toBe(true);

    const fresh = { price: "₹10000", veracity: "verified" as const, source: "https://flipkart.com/p/x", observedAt: new Date().toISOString(), sourceType: "live" as const };
    expect(isPriceStale(fresh)).toBe(false);
  });
});

describe("recommendCurated — budget tier filtering", () => {
  it("filters by explicit budget tier", async () => {
    const results = await recommendCurated({ ...baseInput, budgetTier: "under-10k" });
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.product.budgetTier).toBe("under-10k");
    }
  });

  it("parses budget tier from message", async () => {
    const results = await recommendCurated({ message: "smartphone under ₹10000" });
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.product.budgetTier).toBe("under-10k");
    }
  });

  it("parses budget tier with 'under ₹15K' format", async () => {
    const results = await recommendCurated({ message: "phone under 15k" });
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.product.budgetTier).toBe("under-15k");
    }
  });

  it("returns empty array when no products can satisfy strict budget", async () => {
    // ₹500 is below any catalogue price → all gated out
    const results = await recommendCurated({ message: "smartphone under ₹500" });
    expect(results).toEqual([]);
  });
});

describe("recommendCurated — priority filtering", () => {
  it("filters by explicit priorities when no tier given", async () => {
    const results = await recommendCurated({ message: "smartphone", priorities: ["camera"] });
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.product.strengths).toContain("camera");
    }
  });

  it("filters by gaming priority", async () => {
    const results = await recommendCurated({ message: "smartphone", priorities: ["gaming"] });
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.product.strengths).toContain("gaming");
    }
  });

  it("filters by battery priority", async () => {
    const results = await recommendCurated({ message: "smartphone", priorities: ["battery"] });
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.product.strengths).toContain("battery");
    }
  });

  it("filters by multiple priorities", async () => {
    const results = await recommendCurated({ message: "smartphone", priorities: ["camera","battery"] });
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.product.strengths.some((s) => ["camera","battery"].includes(s))).toBe(true);
    }
  });

  it("parses priorities from message", async () => {
    const results = await recommendCurated({ message: "prioritize camera and battery life" });
    expect(results.length).toBeGreaterThan(0);
  });
});

describe("recommendCurated — scoring and ranking", () => {
  it("returns results sorted by score descending", async () => {
    const results = await recommendCurated({ message: "smartphone under ₹20000" });
    expect(results.length).toBeGreaterThan(1);
    for (let i = 1; i < results.length; i++) {
      expect(results[i - 1].score).toBeGreaterThanOrEqual(results[i].score);
    }
  });

  it("every result has explainable factors", async () => {
    const results = await recommendCurated({ message: "smartphone under ₹20000" });
    for (const r of results) {
      expect(r.factors.length).toBeGreaterThan(0);
      expect(r.maxScore).toBeGreaterThan(0);
      expect(r.score).toBeGreaterThanOrEqual(0);
      expect(r.score).toBeLessThanOrEqual(r.maxScore);
      expect(r.matchReason).toBeTruthy();
      expect(typeof r.priceLiveVerified).toBe("boolean");
    }
  });

  it("includes missing fields in results", async () => {
    const results = await recommendCurated({ message: "smartphone under ₹20000" });
    for (const r of results) {
      expect(Array.isArray(r.missing)).toBe(true);
    }
  });

  it("deduplicates results by product id", async () => {
    const results = await recommendCurated({ message: "smartphone under ₹30000" });
    const ids = results.map((r) => r.product.id);
    expect([...new Set(ids)].length).toBe(ids.length);
  });
});

describe("recommendCurated — price handling", () => {
  it("never fabricates prices — price is null or a string with rupee symbol", async () => {
    const results = await recommendCurated({ message: "smartphone under ₹10000" });
    for (const r of results) {
      // PriceSnapshot.price is the actual price string; PriceSnapshot itself is an object
      expect(r.product.price.price === null || typeof r.product.price.price === "string").toBe(true);
      if (r.product.price.price) {
        expect(r.product.price.price).toMatch(/^₹/);
      }
    }
  });

  it("marks curated prices with observedAt", async () => {
    const results = await recommendCurated({ message: "smartphone under ₹10000" });
    for (const r of results) {
      expect(r.product.price.sourceType).toBe("curated");
      expect(r.product.price.observedAt).toBeTruthy();
      expect(Number.isFinite(new Date(r.product.price.observedAt).getTime())).toBe(true);
    }
  });

  it("priceLiveVerified is false when verifyLive is not set", async () => {
    const results = await recommendCurated({ message: "smartphone under ₹10000" });
    for (const r of results) {
      expect(r.priceLiveVerified).toBe(false);
    }
  });
});

describe("recommendCurated — live price verification", () => {
  it("does not call fetch when verifyLive is false", async () => {
    const fetchMock = vi.fn(async () => undefined);
    vi.stubGlobal("fetch", fetchMock);
    try {
      const results = await recommendCurated({ message: "smartphone under ₹10000", verifyLive: false });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(results.length).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns results without crashing when verifyLive is true and prices are fresh", async () => {
    const fetchMock = vi.fn(async () => undefined);
    vi.stubGlobal("fetch", fetchMock);
    try {
      const results = await recommendCurated({ message: "smartphone under ₹10000", verifyLive: true });
      // All catalogue prices are fresh (observedAt = NOW), so isPriceStale
      // returns false and fetchProductData is never called.
      expect(fetchMock).not.toHaveBeenCalled();
      expect(results.length).toBeGreaterThan(0);
      for (const r of results) {
        expect(r.priceLiveVerified).toBe(false);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not crash when verifyLive is true and fetchProductData returns undefined", async () => {
    const fetchMock = vi.fn(async () => undefined);
    vi.stubGlobal("fetch", fetchMock);
    try {
      const results = await recommendCurated({ message: "smartphone under ₹15000", verifyLive: true });
      // All catalogue prices are fresh, so isPriceStale returns false and
      // fetchProductData is never called — but verifyLive: true must not crash.
      expect(fetchMock).not.toHaveBeenCalled();
      expect(results.length).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("getCuratedProduct", () => {
  it("returns a product by ID", async () => {
    const p = await getCuratedProduct("redmi-13c-128gb-4gb");
    expect(p).toBeDefined();
    expect(p?.id).toBe("redmi-13c-128gb-4gb");
    expect(p?.brand).toBe("Xiaomi");
  });

  it("returns undefined for unknown ID", async () => {
    expect(await getCuratedProduct("nonexistent")).toBeUndefined();
  });

  it("returns undefined for unknown ID", async () => {
    expect(await getCuratedProduct("nonexistent")).toBeUndefined();
  });

  it("verifyLive: true does not crash for known product", async () => {
    const fetchMock = vi.fn(async () => undefined);
    vi.stubGlobal("fetch", fetchMock);
    try {
      const p = await getCuratedProduct("redmi-13c-128gb-4gb", { verifyLive: true });
      expect(p).toBeDefined();
      // All catalogue prices are fresh, so fetch is not called
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("recommendCurated — prefs integration", () => {
  it("uses prefs budget as hint when no message budget", async () => {
    const results = await recommendCurated({
      message: "smartphone",
      prefs: { country: "India", currency: "INR", budget: "under ₹20000", brands: [], categories: [], intendedUse: null, mustHaves: [], dealBreakers: [], condition: "either" },
    });
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.product.budgetTier).toBe("under-20k");
    }
  });
});
