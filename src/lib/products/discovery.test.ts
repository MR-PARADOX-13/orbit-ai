import { describe, it, expect } from "vitest";
import {
  normalizeProduct,
  dedupeProducts,
  isIndividualProductPage,
  type Product,
} from "@/lib/products/schema";
import { priceFromSnippet } from "@/lib/agents/product-source";

const base: Parameters<typeof normalizeProduct>[0] = {
  title: "Sony WH-1000XM5 Wireless Headphones",
  url: "https://www.flipkart.com/sony-wh-1000xm5/p/itm1",
  snippet: "₹28,990, 4.5 stars, 1,200 reviews, in stock",
  price: "₹28,990",
  vendor: "flipkart.com",
  retrievedAt: "2026-10-18T00:00:00Z",
};

describe("discovery: real product listing assembly", () => {
  it("normalizes a real product page row with verified price, brand, specs", () => {
    const p = normalizeProduct(base, "tavily") as Product;
    expect(p.name).toBe("Sony WH-1000XM5 Wireless Headphones");
    expect(p.price).toBe("₹28,990");
    expect(p.priceVeracity).toBe("verified");
    expect(p.brand).toBe("Sony");
    expect(p.productUrl).toContain("flipkart.com");
    expect(p.sourceUrl).toContain("flipkart.com");
    expect(p.currency).toBe("INR");
    expect(p.lastVerifiedAt).not.toBeNull();
  });

  it("rejects a blog/listicle article as a product card", () => {
    expect(isIndividualProductPage("https://gadgets360.com/audio/news/sony-wh-1000xm5-price", "Sony WH-1000XM5 launched at ₹34,990", true)).toBe(false);
    expect(isIndividualProductPage("https://www.cashify.in/blog/best-mobile-phones-under-20000", "Best Mobile Phones Under 20000 You'll Love", true)).toBe(false);
    expect(isIndividualProductPage("https://www.amazon.in/s?k=headphones", "Amazon.in", true)).toBe(false);
  });

  it("rejects a generic category page", () => {
    expect(isIndividualProductPage("https://www.flipkart.com/headphones-store", "Headphones - Top-Rated Picks Starting from ₹799", true)).toBe(false);
    expect(isIndividualProductPage("https://gadgetsnow.indiatimes.com/headphones/filters/price", "Headphones in India with Price", true)).toBe(false);
  });

  it("accepts genuine individual product pages", () => {
    expect(isIndividualProductPage("https://www.flipkart.com/sony-wh-1000xm5/p/itmb7d860129eb21", "Sony WH-1000XM5 Wireless Headphones", true)).toBe(true);
    expect(isIndividualProductPage("https://www.amazon.in/dp/B09HT9G4BR", "Sony WH-1000XM5 Wireless Headphones", false)).toBe(true);
  });
});

describe("discovery: missing fields stay absent, never invented", () => {
  it("missing price → null price, unverified veracity, no rating", () => {
    const p = normalizeProduct({ ...base, price: "Price not verified", snippet: "no numbers here" }, "tavily") as Product;
    expect(p.price).toBeNull();
    expect(p.priceVeracity).toBe("unverified");
    expect(p.rating).toBeNull();
    expect(p.reviewCount).toBeNull();
  });

  it("missing image → imageUrl null", () => {
    const p = normalizeProduct({ ...base, imageUrl: undefined }, "tavily") as Product;
    expect(p.imageUrl).toBeNull();
    const noUrl = normalizeProduct({ ...base, imageUrl: "not a url" }, "tavily") as Product;
    expect(noUrl.imageUrl).toBeNull();
  });

  it("missing rating stays null even when snippets ramble", () => {
    const p = normalizeProduct({ ...base, snippet: "great headphones, no rating mentioned", price: "₹28,990" }, "tavily") as Product;
    expect(p.rating).toBeNull();
  });
});

describe("discovery: dedupe and price conflicts", () => {
  it("collapses the same model across retailers, verified price wins", () => {
    const a = normalizeProduct({ ...base, title: "Sony WH-1000XM5 (Black)", url: "https://a.example/m5", price: "Price not verified" }, "tavily") as Product;
    const b = normalizeProduct({ ...base, title: "Sony WH-1000XM5 Black Wireless", url: "https://b.example/p/1", price: "₹28,000" }, "tavily") as Product;
    const out = dedupeProducts([a, b]);
    expect(out).toHaveLength(1);
    expect(out[0].price).toBe("₹28,000");
  });

  it("discloses conflicting verified prices instead of silently picking one", () => {
    const first = normalizeProduct({ ...base, title: "Sony WH-1000XM5 Wireless", url: "https://a.example/m5", price: "₹28,000" }, "tavily") as Product;
    const other = normalizeProduct({ ...base, title: "Sony WH-1000XM5 Headphones", url: "https://b.example/m5", price: "₹29,990" }, "tavily") as Product;
    const out = dedupeProducts([first, other]);
    expect(out).toHaveLength(1);
    expect(out[0].priceConflicts?.[0]).toMatch(/₹29,990/);
  });
});

describe("discovery: price extraction from snippets only when explicit", () => {
  it("extracts a price only when a snippet states one explicitly", () => {
    expect(priceFromSnippet("available at ₹28,990 with 16GB RAM")).toBe("₹28,990");
    expect(priceFromSnippet("Rs 28,500")).toBe("₹28,500");
    expect(priceFromSnippet("no number here")).toBe("Price not verified");
    expect(priceFromSnippet("₹28,990/-")).toBe("₹28,990");
  });
});
