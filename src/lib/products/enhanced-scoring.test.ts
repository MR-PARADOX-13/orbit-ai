import { describe, it, expect } from "vitest";
import {
  rankProductsEnhanced,
  formatRecommendation,
  enhancedScoreProduct,
  type EnhancedRecommendInput,
  type ProductIdentity,
  type PriceResolution,
  type EvidenceLevel,
} from "@/lib/products/enhanced-scoring";
import type { Product } from "@/lib/products/schema";
import { computeProductIdentity } from "@/lib/products/product-identity";

const baseProduct: Product = {
  id: "p_redmi_13c",
  sourceId: "curated",
  name: "Xiaomi Redmi 13C 128GB 4GB",
  brand: "Xiaomi",
  price: "₹9,245",
  currency: "INR",
  originalPrice: null,
  priceVeracity: "verified",
  productUrl: "https://www.flipkart.com/p/redmi-13c",
  sourceUrl: "https://www.flipkart.com/p/redmi-13c",
  imageUrl: null,
  specs: [
    { key: "RAM", value: "4 GB" },
    { key: "Storage", value: "128 GB" },
    { key: "Display", value: "6.74\" HD+" },
    { key: "Battery", value: "5000 mAh" },
  ],
  rating: 4.2,
  reviewCount: 1500,
  availability: "in stock",
  availabilityVeracity: "verified",
  retailer: "Flipkart",
  retrievedAt: "2026-11-09T00:00:00Z",
  lastVerifiedAt: "2026-11-09T00:00:00Z",
};

const baseIdentity: ProductIdentity = computeProductIdentity("Xiaomi", "Redmi 13C", baseProduct.specs);

const basePriceResolution: PriceResolution = {
  variant: "128GB 4GB",
  state: "verified",
  amount: 9245,
  currency: "INR",
  source: "https://www.flipkart.com/p/redmi-13c",
  observations: [],
  lastVerifiedAt: "2026-11-09T00:00:00Z",
  cacheExpiryAt: "2026-11-09T00:30:00Z",
  message: "Price verified by flipkart.com.",
};

const baseEvidence: EvidenceLevel = "VERIFIED";

const baseInput: EnhancedRecommendInput = {
  products: [baseProduct],
  message: "smartphone under ₹20000",
  budget: "under ₹20000",
  requirements: ["good camera", "long battery"],
  priorities: ["camera", "battery"],
  identities: { [baseProduct.id]: baseIdentity },
  priceResolutions: { [baseProduct.id]: basePriceResolution },
  evidenceLevels: { [baseProduct.id]: baseEvidence },
};

describe("enhanced scoring — enhancedScoreProduct", () => {
  it("produces valid score result", () => {
    const result = enhancedScoreProduct(baseProduct, baseInput);
    expect(result.product.id).toBe("p_redmi_13c");
    expect(result.score).toBeGreaterThan(0);
    expect(result.score).toBeLessThanOrEqual(result.maxScore);
    expect(result.maxScore).toBeGreaterThan(0);
    expect(result.factors.length).toBeGreaterThan(0);
    expect(result.matchReason).toBeTruthy();
    expect(result.standout).toBeTruthy();
    expect(Array.isArray(result.cautions)).toBe(true);
    expect(Array.isArray(result.evidence)).toBe(true);
    expect(Array.isArray(result.uncertainties)).toBe(true);
    expect(result.passesHardConstraints).toBe(true);
  });

  it("includes identity confidence factor", () => {
    const result = enhancedScoreProduct(baseProduct, baseInput);
    const identityFactor = result.factors.find((f: { label: string; points: number }) => f.label === "Product identity confidence");
    expect(identityFactor).toBeDefined();
    expect(identityFactor?.points).toBeGreaterThan(0);
  });

  it("includes price freshness factor", () => {
    const result = enhancedScoreProduct(baseProduct, baseInput);
    const freshnessFactor = result.factors.find((f: { label: string; points: number }) => f.label === "Price freshness");
    expect(freshnessFactor).toBeDefined();
    expect(freshnessFactor?.points).toBeGreaterThan(0);
  });

  it("includes value for money factor", () => {
    const result = enhancedScoreProduct(baseProduct, baseInput);
    const valueFactor = result.factors.find((f: { label: string }) => f.label === "Value for money");
    expect(valueFactor).toBeDefined();
  });

  it("handles product with no identity", () => {
    const input: EnhancedRecommendInput = {
      ...baseInput,
      identities: {},
      priceResolutions: {},
      evidenceLevels: {},
    };
    const result = enhancedScoreProduct(baseProduct, input);
    expect(result.score).toBeGreaterThan(0);
    expect(result.identity).toBeUndefined();
  });

  it("handles product with unknown price", () => {
    const input: EnhancedRecommendInput = {
      ...baseInput,
      priceResolutions: {
        [baseProduct.id]: {
          ...basePriceResolution,
          state: "unknown",
          amount: null,
          message: "Price not verified",
        },
      },
    };
    const result = enhancedScoreProduct(baseProduct, input);
    const freshnessFactor = result.factors.find((f: { label: string; points: number }) => f.label === "Price freshness");
    expect(freshnessFactor?.points).toBe(0);
  });
});

describe("enhanced scoring — rankProductsEnhanced", () => {
  it("returns ranked results sorted by score", () => {
    const results = rankProductsEnhanced(baseInput);
    expect(results.length).toBe(1);
    expect(results[0].product.id).toBe("p_redmi_13c");
  });

  it("returns empty array when no products pass hard constraints", () => {
    const input: EnhancedRecommendInput = {
      ...baseInput,
      products: [],
    };
    expect(rankProductsEnhanced(input)).toEqual([]);
  });

  it("limits results to maxResults", () => {
    const products = [baseProduct, { ...baseProduct, id: "p_2", name: "Samsung Galaxy M14" }];
    const input: EnhancedRecommendInput = {
      ...baseInput,
      products,
      identities: {
        [baseProduct.id]: baseIdentity,
        p_2: computeProductIdentity("Samsung", "Galaxy M14", products[1].specs),
      },
      priceResolutions: {
        [baseProduct.id]: basePriceResolution,
        p_2: { ...basePriceResolution, variant: "128GB 4GB", amount: 11990 },
      },
      evidenceLevels: {
        [baseProduct.id]: baseEvidence,
        p_2: baseEvidence,
      },
      maxResults: 1,
    };
    const results = rankProductsEnhanced(input);
    expect(results.length).toBeLessThanOrEqual(1);
  });

  it("does not include products failing hard constraints", () => {
    const overBudgetProduct: Product = {
      ...baseProduct,
      id: "p_expensive",
      name: "Expensive Phone",
      price: "₹99,999",
      priceVeracity: "verified",
    };
    const input: EnhancedRecommendInput = {
      ...baseInput,
      products: [baseProduct, overBudgetProduct],
      identities: {
        [baseProduct.id]: baseIdentity,
        p_expensive: computeProductIdentity("Unknown", "Expensive Phone", overBudgetProduct.specs),
      },
      priceResolutions: {
        [baseProduct.id]: basePriceResolution,
        p_expensive: { ...basePriceResolution, amount: 99999 },
      },
      evidenceLevels: {
        [baseProduct.id]: baseEvidence,
        p_expensive: baseEvidence,
      },
    };
    const results = rankProductsEnhanced(input);
    expect(results.some((r) => r.product.id === "p_expensive")).toBe(false);
  });
});

describe("enhanced scoring — formatRecommendation", () => {
  it("formats a readable recommendation", () => {
    const result = enhancedScoreProduct(baseProduct, baseInput);
    const formatted = formatRecommendation(result);
    expect(formatted).toContain(baseProduct.name);
    expect(formatted).toContain("score:");
    expect(formatted).toContain("Why:");
    expect(formatted).toContain("Standout:");
  });
});

describe("enhanced scoring — evidence and uncertainty", () => {
  it("includes cautions for stale price", () => {
    const input: EnhancedRecommendInput = {
      ...baseInput,
      priceResolutions: {
        [baseProduct.id]: {
          ...basePriceResolution,
          state: "stale",
          message: "Price last seen on 01/01/2026 — may have changed.",
        },
      },
    };
    const result = enhancedScoreProduct(baseProduct, input);
    expect(result.cautions.some((c: string) => c.includes("outdated"))).toBe(true);
  });

  it("includes uncertainties for missing rating", () => {
    const product: Product = { ...baseProduct, rating: null };
    const result = enhancedScoreProduct(product, baseInput);
    expect(result.uncertainties.some((u: string) => u.includes("rating"))).toBe(true);
  });
});
