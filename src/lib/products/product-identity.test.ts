import { describe, it, expect } from "vitest";
import {
  computeProductIdentity,
  computeCanonicalId,
  areSameProduct,
  areSameVariant,
  classifySource,
  sourceTierRank,
  type ProductIdentity,
} from "@/lib/products/product-identity";
import type { ProductSpec } from "@/lib/products/schema";

describe("product identity — computeCanonicalId", () => {
  it("produces deterministic IDs for same inputs", () => {
    const id1 = computeCanonicalId("Xiaomi", "Redmi 13C", "128GB 4GB");
    const id2 = computeCanonicalId("Xiaomi", "Redmi 13C", "128GB 4GB");
    expect(id1).toBe(id2);
    expect(id1).toMatch(/^pid_[a-z0-9]+$/);
  });

  it("produces different IDs for different variants", () => {
    const id4gb = computeCanonicalId("Xiaomi", "Redmi 13C", "128GB 4GB");
    const id8gb = computeCanonicalId("Xiaomi", "Redmi 13C", "128GB 8GB");
    expect(id4gb).not.toBe(id8gb);
  });

  it("produces different IDs for different models", () => {
    const id1 = computeCanonicalId("Xiaomi", "Redmi 13C", "128GB 4GB");
    const id2 = computeCanonicalId("Samsung", "Galaxy M14", "128GB 4GB");
    expect(id1).not.toBe(id2);
  });

  it("handles null variant", () => {
    const id = computeCanonicalId("Apple", "iPhone SE", null);
    expect(id).toMatch(/^pid_[a-z0-9]+$/);
  });
});

describe("product identity — computeProductIdentity", () => {
  const specs: ProductSpec[] = [
    { key: "RAM", value: "4 GB" },
    { key: "Storage", value: "128 GB" },
    { key: "Display", value: "6.74\" HD+" },
  ];

  it("extracts brand, model, variant, RAM, storage", () => {
    const id = computeProductIdentity("Xiaomi", "Redmi 13C", specs);
    expect(id.brand).toBe("Xiaomi");
    expect(id.model).toBe("Redmi 13C");
    expect(id.variant).toBe("128GB 4GB");
    expect(id.ramGb).toBe(4);
    expect(id.storageGb).toBe(128);
  });

  it("normalizes brand casing", () => {
    const id = computeProductIdentity("XIAOMI", "Redmi 13C", specs);
    expect(id.brand).toBe("Xiaomi");
  });

  it("handles missing RAM/storage specs", () => {
    const id = computeProductIdentity("Apple", "iPhone SE", [
      { key: "Display", value: "4.7\" Retina HD" },
    ]);
    expect(id.variant).toBeNull();
    expect(id.ramGb).toBeNull();
    expect(id.storageGb).toBeNull();
  });

  it("extracts generation from model name", () => {
    const id13 = computeProductIdentity("Xiaomi", "Redmi 13C", specs);
    expect(id13.generation).toBe(13);

    const idSe = computeProductIdentity("Apple", "iPhone SE (2022)", specs);
    expect(idSe.generation).toBe(2022);
  });
});

describe("product identity — areSameProduct / areSameVariant", () => {
  const base: ProductIdentity = {
    brand: "Xiaomi",
    model: "Redmi 13C",
    variant: "128GB 4GB",
    ramGb: 4,
    storageGb: 128,
    generation: 13,
    canonicalId: computeCanonicalId("Xiaomi", "Redmi 13C", "128GB 4GB"),
  };

  it("same canonicalId → same product", () => {
    const other = { ...base, canonicalId: base.canonicalId };
    expect(areSameProduct(base, other)).toBe(true);
  });

  it("different canonicalId → different product", () => {
    const other = { ...base, canonicalId: computeCanonicalId("Samsung", "Galaxy M14", "128GB 4GB") };
    expect(areSameProduct(base, other)).toBe(false);
  });

  it("same variant → same variant", () => {
    const other = { ...base, canonicalId: base.canonicalId };
    expect(areSameVariant(base, other)).toBe(true);
  });

  it("different RAM → different variant", () => {
    const other = { ...base, ramGb: 8, storageGb: 128, canonicalId: base.canonicalId };
    expect(areSameVariant(base, other)).toBe(false);
  });

  it("different storage → different variant", () => {
    const other = { ...base, ramGb: 4, storageGb: 256, canonicalId: base.canonicalId };
    expect(areSameVariant(base, other)).toBe(false);
  });
});

describe("product identity — classifySource", () => {
  it("classifies manufacturer domains", () => {
    expect(classifySource("https://www.xiaomi.com/product/123")).toBe("manufacturer");
    expect(classifySource("https://www.apple.com/iphone-se/")).toBe("manufacturer");
    expect(classifySource("https://www.samsung.com/galaxy/")).toBe("manufacturer");
  });

  it("classifies retailer domains", () => {
    expect(classifySource("https://www.flipkart.com/p/123")).toBe("retailer");
    expect(classifySource("https://www.amazon.in/dp/B000")).toBe("retailer");
  });

  it("classifies review domains", () => {
    expect(classifySource("https://www.gsmarena.com/review")).toBe("review");
    expect(classifySource("https://www.91mobiles.com/phone")).toBe("review");
  });

  it("classifies unknown sources as snippet", () => {
    expect(classifySource("https://some-random-blog.com/post")).toBe("snippet");
    expect(classifySource(null)).toBe("snippet");
  });
});

describe("product identity — sourceTierRank", () => {
  it("ranks manufacturer highest", () => {
    expect(sourceTierRank("manufacturer")).toBe(5);
    expect(sourceTierRank("retailer")).toBe(4);
    expect(sourceTierRank("review")).toBe(3);
    expect(sourceTierRank("comparison")).toBe(2);
    expect(sourceTierRank("snippet")).toBe(1);
  });
});
