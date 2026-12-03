import { describe, it, expect } from "vitest";
import { normalizeProduct, dedupeProducts, productId, safeUrl, isIndividualProductPage, type Product } from "@/lib/products/schema";

const base = {
  title: "Laptop X1",
  url: "https://www.smartprix.com/laptops/x1",
  snippet: "₹62,990, 4.5 stars, 1,200 reviews, in stock",
  price: "₹62,990",
  vendor: "smartprix.com",
  retrievedAt: "2026-10-18T00:00:00Z",
};

describe("product schema", () => {
  it("validates a good row with explicit source-stated fields", () => {
    const p = normalizeProduct(base);
    // canonicalProductUrl strips www
    expect(p.id).toBe(productId("https://smartprix.com/laptops/x1", "Laptop X1"));
    expect(p.price).toBe("₹62,990");
    expect(p.priceVeracity).toBe("verified");
    expect(p.rating).toBe(4.5);
    // A sentence like "25/5" (misread from text) must be rejected, not shown as a rating.
    expect(normalizeProduct({ title: "t", url: "https://a.in/b", snippet: "scored 25/5 on some scale" }).rating).toBeNull();
    expect(p.reviewCount).toBe(1200);
    expect(p.availability).toBe("in stock");
    expect(p.currency).toBe("INR");
    expect(typeof p.retrievedAt).toBe("string");
    // Brand and specs should be extracted
    expect(p.brand).toBeNull(); // no known brand in test data
    expect(Array.isArray(p.specs)).toBe(true);
  });

  it("curated snapshot prices are never labelled verified", () => {
    const p = normalizeProduct({ ...base, price: "₹9,245", vendor: "Manufacturer page / retailer listing" }, "curated");
    expect(p.price).toBe("₹9,245");
    expect(p.priceVeracity).toBe("unverified");
    expect(p.lastVerifiedAt).toBeNull();
  });

  it("unverified price from a lead stays unverified and null", () => {
    const p = normalizeProduct({ ...base, price: "Price not verified", snippet: "no numbers" });
    expect(p.price).toBeNull();
    expect(p.priceVeracity).toBe("unverified");
    expect(p.rating).toBeNull();
    expect(p.reviewCount).toBeNull();
    expect(p.availability).toBeNull();
    expect(p.availabilityVeracity).toBe("unavailable");
  });

  it("rejects malformed/unsafe URLs", () => {
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl("not a url")).toBeNull();
    expect(safeUrl("https://ok.example.com/a")).toContain("https://ok.example.com/a");
    const p = normalizeProduct({ ...base, url: "ftp://bad.example.com" });
    expect(p.productUrl).toBeNull();
  });

  it("never throws on garbage rows", () => {
    const p = normalizeProduct({});
    expect(p.name).toBe("Unknown product");
    expect(p.sourceUrl).toBeNull();
  });

  it("dedupes by URL and by exact name, keeps order of first sightings", () => {
    const a = normalizeProduct(base);
    const aDupe = normalizeProduct(base, "tavily");
    const b = normalizeProduct({ ...base, title: "Laptop X1", url: "https://other.example.com/x1" });
    const c = normalizeProduct({ ...base, title: "Different name", url: "https://other.example.com/c" });
    const out = dedupeProducts([a, aDupe, b, c]);
    expect(out).toHaveLength(2);
    expect(out[0].sourceUrl).toContain("smartprix");
    expect(out.map((p) => (p as Product).id)).toContain(c.id);
  });

  it("collapses the same model across retailers, honouring a verified price", () => {
    const shopA = normalizeProduct({ ...base, title: "Sony WH-1000XM5 Wireless Headphones (Black)", url: "https://a.example/m5", price: "Price not verified" });
    const shopB = normalizeProduct({ ...base, title: "Sony WH-1000XM5 Black Wireless", url: "https://b.example/p/1", price: "₹28,000" });
    const out = dedupeProducts([shopA, shopB]);
    expect(out).toHaveLength(1);
    expect(out[0].price).toBe("₹28,000");
  });

  it("keeps capacity/size variants and different models as distinct", () => {
    const a = normalizeProduct({ ...base, title: "AirPods Pro 64GB", url: "https://a.example/64", price: "₹9,000" });
    const b = normalizeProduct({ ...base, title: "AirPods Pro 128GB", url: "https://b.example/128", price: "₹11,000" });
    const c = normalizeProduct({ ...base, title: "AirPods Pro 2", url: "https://b.example/pp2", price: "₹21,000" });
    expect(dedupeProducts([a, b, c])).toHaveLength(3);
  });

  it("discloses conflicting verified prices instead of silently keeping one", () => {
    const first = normalizeProduct({ ...base, title: "Sony WH-1000XM5 Wireless", url: "https://a.example/m5", price: "₹28,000" });
    const other = normalizeProduct({ ...base, title: "Sony WH-1000XM5 Headphones", url: "https://b.example/m5", price: "₹29,990" });
    const out = dedupeProducts([first, other]);
    expect(out).toHaveLength(1);
    expect(out[0].price).toBe("₹28,000");
    expect(out[0].priceConflicts?.[0]).toMatch(/₹29,990/);
  });

  it("does not count equal verified prices as a conflict", () => {
    const first = normalizeProduct({ ...base, title: "Galaxy Buds A XB1000", url: "https://a.example/1", price: "₹4,999" });
    const twin = normalizeProduct({ ...base, title: "Galaxy Buds A (XB1000)", url: "https://b.example/2", price: "₹4,999" });
    const out = dedupeProducts([first, twin]);
    expect(out).toHaveLength(1);
    expect(out[0].priceConflicts).toBeUndefined();
  });

  it("unverified second-source prices never create conflicts", () => {
    const lead = normalizeProduct({ ...base, title: "Echo Dot 5 ab12cd", url: "https://c.example/1" });
    const second = normalizeProduct({ ...base, title: "Echo Dot ab12cd device", url: "https://d.example/2" });
    const out = dedupeProducts([lead, second]);
    expect(out).toHaveLength(1);
    expect(out[0].priceConflicts).toBeUndefined();
  });

  it("stale observations keep their retrievable timestamp in the surviving row", () => {
    const fresh = normalizeProduct({ ...base, title: "Watch 7 WG11aa", url: "https://w.example/7", price: "₹20,000" });
    const old = normalizeProduct({ ...base, title: "Watch 7 GPS", url: "https://w2.example/7", price: "₹25,000", retrievedAt: "2024-01-01T00:00:00.000Z" });
    const out = dedupeProducts([fresh, old]);
    expect(out).toHaveLength(2);
    expect(() => new Date(out[1].retrievedAt).toISOString()).not.toThrow();
  });

  it("produces distinct IDs for different products", () => {
    expect(productId(null, "A")).not.toBe(productId(null, "B"));
  });

  it("accepts only individual product pages as cards", () => {
    // category / search / article pages are never cards
    expect(isIndividualProductPage("https://www.amazon.in/s?k=headphones", "Amazon.in", true)).toBe(false);
    expect(isIndividualProductPage("https://www.flipkart.com/headphones-store", "Headphones - Top-Rated Picks Starting from ₹799", true)).toBe(false);
    expect(isIndividualProductPage("https://gadgetsnow.indiatimes.com/headphones/filters/price/headphones-in-india", "Headphones in India with Price", true)).toBe(false);
    // news articles are never retailer listings even when they state a price
    expect(isIndividualProductPage("https://www.gadgets360.com/audio/news/sony-wh-1000xm5-headphones-price", "Sony WH-1000XM5 launched at ₹34,990", true)).toBe(false);
    expect(isIndividualProductPage("https://www.cashify.in/blog/best-mobile-phones", "Best Mobile Phone Under 20000 You'll Love", true)).toBe(false);
    // social/video posts are never product pages, even with product-ish slugs
    expect(isIndividualProductPage("https://www.instagram.com/reel/DbbVp3Exzed", "Premium Budget Headphones", false)).toBe(false);
    expect(isIndividualProductPage("https://youtube.com/watch?v=aHhsqibTweU", "Wireless Headphones Review", true)).toBe(false);
    // real individual product pages are cards (with or without price)
    expect(isIndividualProductPage("https://www.flipkart.com/sony-wh-1000xm5/p/itmb7d860129eb21", "Sony WH-1000XM5 Wireless Headphones", true)).toBe(true);
    expect(isIndividualProductPage("https://www.amazon.in/dp/B09HT9G4BR", "Sony WH-1000XM5 Wireless Headphones", false)).toBe(true);
    expect(isIndividualProductPage("https://www.samsung.com/in/smartphones/galaxy-m/galaxy-m35-5g-dark-blue-128gb-sm-m356bdbdins", "Galaxy M35 5G 8GB/128GB (Dark Blue)", true)).toBe(true);
    // marketplace service / store / search pages are NOT products even when priced
    expect(isIndividualProductPage("https://www.amazon.in/amazonprime", "Amazon.in: Amazon Prime - Shopping Plans starting ₹399/year", true)).toBe(false);
    expect(isIndividualProductPage("https://www.flipkart.com/laptops-store", "Laptop - BBD Deals from ₹20,990*", true)).toBe(false);
    expect(isIndividualProductPage("https://www.flipkart.com/q/gaming-laptop-under-60000", "Gaming Laptops Under 60000 - Buy Online", true)).toBe(false);
    expect(isIndividualProductPage("https://www.flipkart.com/laptops/~laptops-under-rs60000/pr", "Online Shopping India", true)).toBe(false);
    // editorial "under ₹N" pages are not products even without a listicle word
    expect(isIndividualProductPage("https://www.asus.com/in/content/laptops-under-60000-level-your-productivity-with-budget-options", "Laptops Under 60000 Online for Daily Use in India", true)).toBe(false);
    // no URL: only an explicit price makes it card-worthy
    expect(isIndividualProductPage(null, "Some product", false)).toBe(false);
    expect(isIndividualProductPage(null, "Some product", true)).toBe(true);
  });
});
