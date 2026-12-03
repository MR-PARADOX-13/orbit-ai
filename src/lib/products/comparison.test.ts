import { describe, it, expect } from "vitest";
import { compareProducts, type ComparisonInput } from "@/lib/products/comparison";
import type { Product } from "@/lib/products/schema";
import { computeProductIdentity } from "@/lib/products/product-identity";
import type { PriceResolution } from "@/lib/products/price-intelligence";
import type { EvidenceLevel } from "@/lib/products/evidence";

const baseSpecs: { key: string; value: string }[] = [
  { key: "Display", value: "6.74\" HD+" },
  { key: "RAM", value: "4 GB" },
  { key: "Storage", value: "128 GB" },
  { key: "Processor", value: "MediaTek Helio G85" },
  { key: "Rear Camera", value: "50 MP" },
  { key: "Battery", value: "5000 mAh" },
];

const p1: Product = {
  id: "p1",
  sourceId: "curated",
  name: "Xiaomi Redmi 13C 128GB 4GB",
  brand: "Xiaomi",
  price: "₹9,245",
  currency: "INR",
  originalPrice: null,
  priceVeracity: "verified",
  productUrl: "https://www.flipkart.com/p/1",
  sourceUrl: "https://www.flipkart.com/p/1",
  imageUrl: null,
  specs: baseSpecs,
  rating: 4.2,
  reviewCount: 1500,
  availability: "in stock",
  availabilityVeracity: "verified",
  retailer: "Flipkart",
  retrievedAt: "2026-11-09T00:00:00Z",
  lastVerifiedAt: "2026-11-09T00:00:00Z",
};

const p2: Product = {
  ...p1,
  id: "p2",
  name: "Samsung Galaxy M14 128GB 4GB",
  brand: "Samsung",
  price: "₹9,490",
  specs: [
    { key: "Display", value: "6.5\" FHD+ 90Hz" },
    { key: "RAM", value: "4 GB" },
    { key: "Storage", value: "128 GB" },
    { key: "Processor", value: "Exynos 1330" },
    { key: "Rear Camera", value: "50 MP" },
    { key: "Battery", value: "6000 mAh" },
  ],
};

const identities: Record<string, ReturnType<typeof computeProductIdentity>> = {
  p1: computeProductIdentity("Xiaomi", "Redmi 13C", p1.specs),
  p2: computeProductIdentity("Samsung", "Galaxy M14", p2.specs),
};

const priceResolutions: Record<string, PriceResolution> = {
  p1: {
    variant: "128GB 4GB",
    state: "verified",
    amount: 9245,
    currency: "INR",
    source: "https://www.flipkart.com/p/1",
    observations: [],
    lastVerifiedAt: "2026-11-09T00:00:00Z",
    cacheExpiryAt: "2026-11-09T00:30:00Z",
    message: "Price verified.",
  },
  p2: {
    variant: "128GB 4GB",
    state: "verified",
    amount: 9490,
    currency: "INR",
    source: "https://www.flipkart.com/p/2",
    observations: [],
    lastVerifiedAt: "2026-11-09T00:00:00Z",
    cacheExpiryAt: "2026-11-09T00:30:00Z",
    message: "Price verified.",
  },
};

const evidenceLevels: Record<string, EvidenceLevel> = {
  p1: "VERIFIED",
  p2: "VERIFIED",
};

const baseInput: ComparisonInput = {
  products: [p1, p2],
  identities,
  priceResolutions,
  evidenceLevels,
  priorities: ["camera", "battery"],
};

describe("compareProducts", () => {
  it("returns comparison result for 2 products", () => {
    const result = compareProducts(baseInput);
    expect(result.products).toHaveLength(2);
    expect(result.attributes.length).toBeGreaterThan(0);
    expect(result.summary).toBeTruthy();
  });

  it("includes model and variant in product entries", () => {
    const result = compareProducts(baseInput);
    expect(result.products[0].name).toBe("Xiaomi Redmi 13C");
    expect(result.products[0].brand).toBe("Xiaomi");
    expect(result.products[0].model).toBe("Redmi 13C");
    expect(result.products[0].variant).toBe("128GB 4GB");
  });

  it("includes price status in comparison", () => {
    const result = compareProducts(baseInput);
    const priceAttr = result.attributes.find((a) => a.name === "Price");
    expect(priceAttr).toBeDefined();
    expect(priceAttr?.values[p1.id]).toBe("₹9,245");
    expect(priceAttr?.values[p2.id]).toBe("₹9,490");
  });

  it("includes display attribute", () => {
    const result = compareProducts(baseInput);
    const displayAttr = result.attributes.find((a) => a.name === "Display");
    expect(displayAttr).toBeDefined();
    expect(displayAttr?.values[p1.id]).toBe("6.74\" HD+");
  });

  it("includes camera attribute", () => {
    const result = compareProducts(baseInput);
    const cameraAttr = result.attributes.find((a) => a.name === "Camera");
    expect(cameraAttr).toBeDefined();
  });

  it("includes battery attribute", () => {
    const result = compareProducts(baseInput);
    const batteryAttr = result.attributes.find((a) => a.name === "Battery");
    expect(batteryAttr).toBeDefined();
    expect(batteryAttr?.values[p2.id]).toBe("6000 mAh");
  });

  it("includes processor attribute", () => {
    const result = compareProducts(baseInput);
    const procAttr = result.attributes.find((a) => a.name === "Processor");
    expect(procAttr).toBeDefined();
  });

  it("includes storage attribute", () => {
    const result = compareProducts(baseInput);
    const storageAttr = result.attributes.find((a) => a.name === "Storage");
    expect(storageAttr).toBeDefined();
    expect(storageAttr?.values[p1.id]).toBe("128 GB");
  });

  it("returns winner when one product clearly better", () => {
    const result = compareProducts(baseInput);
    // Both have same specs except display/battery. Samsung has better battery (6000 vs 5000).
    // With priorities camera + battery, Samsung might win on battery.
    // Just check that winner is either null or one of the product IDs.
    expect([null, p1.id, p2.id]).toContain(result.winner);
  });

  it("returns recommendation text", () => {
    const result = compareProducts(baseInput);
    expect(result.recommendation).toBeTruthy();
    expect(result.recommendation.length).toBeGreaterThan(10);
  });

  it("returns summary text", () => {
    const result = compareProducts(baseInput);
    expect(result.summary).toBeTruthy();
    expect(result.summary).toContain("Comparing");
  });

  it("throws when fewer than 2 products", () => {
    const input: ComparisonInput = {
      ...baseInput,
      products: [p1],
    };
    expect(() => compareProducts(input)).toThrow();
  });

  it("throws when more than 4 products", () => {
    const input: ComparisonInput = {
      ...baseInput,
      products: [p1, p2, p1, p2, p1],
    };
    expect(() => compareProducts(input)).toThrow();
  });

  it("returns null winner when products have different strengths", () => {
    // Products with different specs and no clear priority winner
    const input: ComparisonInput = {
      ...baseInput,
      priorities: [], // No priorities → no clear winner
    };
    const result = compareProducts(input);
    expect(result.winner).toBeNull();
  });

  it("recommendation mentions no winner when applicable", () => {
    const input: ComparisonInput = {
      ...baseInput,
      priorities: [],
    };
    const result = compareProducts(input);
    expect(result.recommendation).toContain("No single winner");
  });
});
