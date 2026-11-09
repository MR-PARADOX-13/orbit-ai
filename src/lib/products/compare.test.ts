import { describe, it, expect } from "vitest";
import { compareProducts } from "@/lib/products/compare";
import { normalizeProduct } from "@/lib/products/schema";

const mk = (over: Parameters<typeof normalizeProduct>[0]) => normalizeProduct({ vendor: "x.example.com", ...over });

describe("compareProducts", () => {
  it("builds side-by-side rows over 2-4 products with missing values unavailable", () => {
    const a = mk({ title: "Laptop A", price: "₹70,000" });
    const b = mk({ title: "Laptop B", price: "Price not verified" });
    const res = compareProducts([a, b], ["16 gb ram"], "under ₹80,000", "laptop");
    expect(res.columns.map((c) => c.name)).toEqual(["Laptop A", "Laptop B"]);
    const priceRow = res.rows.find((r) => r.attribute === "Price");
    expect(priceRow?.values).toEqual(["₹70,000", "Price not verified"]);
    const countRow = res.rows.find((r) => r.attribute === "Review count");
    expect(countRow?.values).toEqual([null, null]);
  });

  it("caps comparison at 4 products", () => {
    const five = [1, 2, 3, 4, 5].map((i) => mk({ title: `L${i}`, price: `₹${i}0,000` }));
    expect(compareProducts(five, [], undefined, "laptop").columns).toHaveLength(4);
  });

  it("flags genuine differences only", () => {
    const a = mk({ title: "Laptop A", price: "₹70,000" });
    const b = mk({ title: "Laptop B", price: "₹85,000" });
    const res = compareProducts([a, b], [], undefined, "laptop");
    expect(res.differences.some((d) => d.attribute === "Price")).toBe(true);
    const same = compareProducts([mk({ title: "Laptop A", price: "₹70,000" }), mk({ title: "A2", price: "₹70,000" })], [], undefined, "laptop");
    expect(same.differences.some((d) => d.attribute === "Price")).toBe(false);
  });

  it("names a winner with an explainable why and marks missing data", () => {
    const a = mk({ title: "Winner 16 gb rtx", price: "₹70,000" });
    const b = mk({ title: "Other", price: null });
    const res = compareProducts([a, b], ["16 gb rtx"], "under ₹80,000", "laptop");
    expect(res.winner?.name).toBe("Winner 16 gb rtx");
    expect(res.winner?.why.length).toBeGreaterThan(0);
  });

  it("difference notes tie to a stated need when the attribute is one the user named", () => {
    const a = mk({ title: "A", price: "₹70,000" });
    const b = mk({ title: "B", price: "₹75,000" });
    const res = compareProducts([a, b], ["low price value"], undefined, "laptop");
    const price = res.differences.find((d) => d.attribute === "Price");
    expect(price?.note).toContain("low price value");
  });

  it("handles empty comparison without throwing", () => {
    const res = compareProducts([], [], undefined, "laptop");
    expect(res.columns).toHaveLength(0);
    expect(res.winner).toBeNull();
  });
});
