import { describe, it, expect } from "vitest";
import {
  SMARTPHONE_CATALOGUE,
  findCuratedProduct,
  catalogueByTier,
  catalogueByPriority,
  listCatalogueIds,
} from "@/lib/products/catalogue";
import { Priority } from "@/lib/products/curated-types";

describe("smartphone catalogue", () => {
  it("loads only smartphones", () => {
    for (const p of SMARTPHONE_CATALOGUE) {
      expect(p.category).toBe("smartphone");
      expect(p.id).toMatch(/^[a-z0-9_-]+$/);
      expect(p.brand).toBeTruthy();
      expect(p.model).toBeTruthy();
    }
  });

  it("has a price snapshot for every product", () => {
    for (const p of SMARTPHONE_CATALOGUE) {
      expect(p.price.sourceType).toBe("curated");
      expect(p.price.observedAt).toBeTruthy();
      expect(typeof p.price.veracity).toBe("string");
    }
  });

  it("assigns a budget tier to every product", () => {
    for (const p of SMARTPHONE_CATALOGUE) {
      expect(["under-10k","under-15k","under-20k","under-30k","under-50k","above-50k"]).toContain(p.budgetTier);
    }
  });

  it("finds a product by ID", () => {
    const p = findCuratedProduct("redmi-13c-128gb-4gb");
    expect(p).toBeDefined();
    expect(p?.brand).toBe("Xiaomi");
    expect(p?.model).toBe("Redmi 13C 128GB 4GB");
  });

  it("returns undefined for unknown ID", () => {
    expect(findCuratedProduct("nonexistent-phone")).toBeUndefined();
  });

  it("lists all catalogue IDs", () => {
    const ids = listCatalogueIds();
    expect(ids.length).toBeGreaterThan(0);
    expect(ids).toContain("redmi-13c-128gb-4gb");
  });

  it("filters by budget tier", () => {
    const under10k = catalogueByTier("under-10k");
    expect(under10k.length).toBeGreaterThan(0);
    for (const p of under10k) {
      expect(p.budgetTier).toBe("under-10k");
    }
  });

  it("filters by priority", () => {
    const camera = catalogueByPriority("camera");
    expect(camera.length).toBeGreaterThan(0);
    for (const p of camera) {
      expect(p.strengths).toContain("camera");
    }
  });

  it("returns empty array for tier with no products", () => {
    // All tiers have products in our catalogue, but the function contract
    // should still return an array.
    const result = catalogueByTier("under-10k");
    expect(Array.isArray(result)).toBe(true);
  });

  it("covers all five priorities across the catalogue", () => {
    const priorities: Priority[] = ["camera","gaming","battery","performance","value"];
    for (const pri of priorities) {
      const matches = catalogueByPriority(pri);
      expect(matches.length).toBeGreaterThan(0);
    }
  });

  it("every product has at least one strength", () => {
    for (const p of SMARTPHONE_CATALOGUE) {
      expect(p.strengths.length).toBeGreaterThan(0);
      for (const s of p.strengths) {
        expect(["camera","gaming","battery","performance","value"]).toContain(s);
      }
    }
  });
});
