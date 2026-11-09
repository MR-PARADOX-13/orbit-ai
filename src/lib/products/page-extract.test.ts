import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  extractProductFromHtml,
  fetchProductData,
  productPageCache,
} from "@/lib/products/page-extract";
const productPageHtml = (jsonLd?: string, ogImage?: string, extraHead = "") => `<!doctype html><html><head>${extraHead}
${jsonLd ? `<script type="application/ld+json">${jsonLd}</script>` : ""}
${ogImage ? `<meta property="og:image" content="${ogImage}"/>` : ""}
</head><body>product page</body></html>`;

describe("extractProductFromHtml — JSON-LD Product/Offer extraction", () => {
  it("extracts verified price, currency, image, brand, rating, availability, specs", () => {
    const jsonLd = JSON.stringify({
      "@type": "Product",
      name: "Samsung Galaxy M14 5G",
      url: "https://www.91mobiles.com/samsung-galaxy-m14-price-in-india",
      image: "https://cdn.example.com/m14.jpg",
      brand: { name: "Samsung" },
      description: "6000 mAh battery, 50 MP camera",
      offers: {
        "@type": "Offer",
        price: "9190",
        priceCurrency: "INR",
        priceValidUntil: "2026-12-01",
        availability: "https://schema.org/InStock",
        url: "https://www.91mobiles.com/samsung-galaxy-m14-price-in-india",
      },
      aggregateRating: {
        "@type": "AggregateRating",
        ratingValue: "4.2",
        reviewCount: "1,250",
      },
    });
    const out = extractProductFromHtml(productPageHtml(jsonLd), "https://www.91mobiles.com/samsung-galaxy-m14-price-in-india");
    expect(out.name).toBe("Samsung Galaxy M14 5G");
    expect(out.price).toBe("9190");
    expect(out.currency).toBe("INR");
    expect(out.imageUrl).toBe("https://cdn.example.com/m14.jpg");
    expect(out.brand).toBe("Samsung");
    expect(out.availability).toBe("in stock");
    expect(out.rating).toBe(4.2);
    expect(out.reviewCount).toBe(1250);
    expect(out.sourceUrl).toContain("91mobiles.com");
  });

  it("reads price from top-level Product price field", () => {
    const jsonLd = JSON.stringify({
      "@type": "Product",
      name: "Redmi Note 13",
      price: "10999",
      priceCurrency: "INR",
      url: "https://retailer.example/redmi-note-13",
    });
    const out = extractProductFromHtml(productPageHtml(jsonLd), "https://retailer.example/redmi-note-13");
    expect(out.price).toBe("10999");
    expect(out.currency).toBe("INR");
    expect(out.price).not.toBeNull();
  });

  it("falls back to og:image when JSON-LD has no image", () => {
    const jsonLd = JSON.stringify({
      "@type": "Product",
      name: "Phone X",
      offers: { price: "5000", priceCurrency: "INR" },
    });
    const out = extractProductFromHtml(
      productPageHtml(jsonLd, "https://cdn.example.com/og-phone.jpg"),
      "https://retailer.example/phone-x",
    );
    expect(out.imageUrl).toBe("https://cdn.example.com/og-phone.jpg");
  });

  it("rejects logo / tracking-pixel images", () => {
    const out = extractProductFromHtml(
      productPageHtml(JSON.stringify({ "@type": "Product", name: "Phone" }), "https://cdn.example.com/logo.png"),
      "https://retailer.example/phone",
    );
    expect(out.imageUrl).toBeNull();
  });

  it("missing price stays null, never invented", () => {
    const out = extractProductFromHtml(
      productPageHtml(JSON.stringify({ "@type": "Product", name: "Phone" }), undefined),
      "https://retailer.example/phone",
    );
    expect(out.price).toBeNull();
    expect(out.currency).toBeNull();
  });

  it("stale price is still extracted as stated (not treated as live)", () => {
    const jsonLd = JSON.stringify({
      "@type": "Product",
      name: "Old Phone",
      offers: { price: "7999", priceCurrency: "INR", priceValidUntil: "2025-01-01" },
    });
    const out = extractProductFromHtml(productPageHtml(jsonLd), "https://retailer.example/old-phone");
    expect(out.price).toBe("7999");
    // The extractor reports what the page states; freshness is a cache/TTL concern upstream.
    expect(out.currency).toBe("INR");
  });

  it("non-product JSON-LD is ignored", () => {
    const jsonLd = JSON.stringify([
      { "@type": "Organization", name: "Retailer Corp" },
      { "@type": "Product", name: "Real Phone", offers: { price: "6000", priceCurrency: "INR" } },
    ]);
    const out = extractProductFromHtml(productPageHtml(jsonLd), "https://retailer.example/");
    expect(out.name).toBe("Real Phone");
    expect(out.price).toBe("6000");
  });

  it("returns nulls on empty page", () => {
    const out = extractProductFromHtml(productPageHtml(), "https://retailer.example/");
    expect(out.name).toBeNull();
    expect(out.price).toBeNull();
    expect(out.imageUrl).toBeNull();
    expect(out.sourceUrl).toBe("https://retailer.example/");
  });

  it("extracts specs from non-standard JSON-LD fields", () => {
    const jsonLd = JSON.stringify({
      "@type": "Product",
      name: "Phone",
      color: "Midnight Black",
      ram: "6 GB",
      storage: "128 GB",
      battery: "6000 mAh",
    });
    const out = extractProductFromHtml(productPageHtml(jsonLd), "https://retailer.example/phone");
    const keys = out.specs.map((s) => s.key);
    expect(keys).toContain("color");
    expect(keys).toContain("ram");
    expect(keys).toContain("storage");
    expect(keys).toContain("battery");
  });
});

describe("fetchProductData — network boundary", () => {
  beforeEach(() => {
    productPageCache.clear();
    vi.unstubAllGlobals();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetches and extracts from a real product page", async () => {
    const html = productPageHtml(
      JSON.stringify({
        "@type": "Product",
        name: "Galaxy M14",
        offers: { price: "9190", priceCurrency: "INR", availability: "https://schema.org/InStock" },
      }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(html, { status: 200, headers: { "content-type": "text/html" } })),
    );
    const result = await fetchProductData("https://retailer.example/m14");
    expect(result?.name).toBe("Galaxy M14");
    expect(result?.price).toBe("9190");
    expect(result?.currency).toBe("INR");
    expect(result?.availability).toBe("in stock");
    vi.unstubAllGlobals();
  });

  it("returns undefined on network failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }));
    const result = await fetchProductData("https://retailer.example/m14");
    expect(result).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it("returns undefined on non-HTML response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })),
    );
    const result = await fetchProductData("https://retailer.example/m14");
    expect(result).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it("returns undefined on HTTP error status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("blocked", { status: 403 })),
    );
    const result = await fetchProductData("https://retailer.example/m14");
    expect(result).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it("caches fetched pages within TTL", async () => {
    const html = productPageHtml(
      JSON.stringify({ "@type": "Product", name: "Cached Phone", offers: { price: "4000", priceCurrency: "INR" } }),
    );
    const fetchMock = vi.fn(async () => new Response(html, { status: 200, headers: { "content-type": "text/html" } }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchProductData("https://retailer.example/cached");
    await fetchProductData("https://retailer.example/cached");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("rejects non-http(s) URLs safely", async () => {
    const result = await fetchProductData("ftp://bad.example.com/p");
    expect(result).toBeUndefined();
  });
});
