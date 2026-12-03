import { describe, expect, it } from "vitest";
import {
  extractFromHtml,
  isUsableProductImage,
  normalizeImageUrl,
  type ImageCandidate,
} from "@/lib/products/extract-image";

const html = (o = "") => `<!doctype html><html><head>${o}</head><body>x</body></html>`;

describe("isUsableProductImage", () => {
  const ok: ImageCandidate = { url: "https://x.example/img/sony-wh-1000xm5.jpg", w: null, h: null };

  it("accepts cdn product-shot URLs", () => {
    expect(isUsableProductImage(ok)).toBe(true);
  });

  it("rejects 1x1/tracking pixels, logos, sprites, icons and placeholders", () => {
    for (const url of [
      "https://x.example/px.gif?w=1&h=1",
      "https://x.example/1x1.png",
      "https://x.example/logo-90x40.png",
      "https://x.example/assets/sprite.png",
      "https://x.example/icon.png",
      "https://x.example/img/placeholder.png",
      "data:image/png;base64,AAAA",
      "https://x.example/px/trk?id=123",
    ]) {
      const c: ImageCandidate = { url, w: null, h: null };
      expect(isUsableProductImage(c), url).toBe(false);
    }
  });

  it("rejects tiny intrinsic pixels and non-http schemes", () => {
    expect(isUsableProductImage({ url: "https://x.example/a.jpg", w: 56, h: 56 })).toBe(false);
    expect(isUsableProductImage({ url: "https://x.example/a.jpg", w: 301, h: 200 })).toBe(true);
  });
});

describe("normalizeImageUrl", () => {
  it("resolves relative URLs against the page URL and rejects junk", () => {
    expect(normalizeImageUrl("/img/product.jpg?x", "https://shop.example/p/1")).toEqual([
      { url: "https://shop.example/img/product.jpg?x", w: null, h: null },
    ]);
    expect(normalizeImageUrl("javascript:void(0)", "https://shop.example/p/1")).toEqual([]);
    // first candidate wins from an array
    expect(
      normalizeImageUrl(["/a.jpg", "https://cdn.shop.example/b.jpg"], "https://shop.example/p/1").length,
    ).toBe(2);
  });
});

describe("extractFromHtml", () => {
  it("reads og:image", () => {
    const out = extractFromHtml(html('<meta property="og:image" content="https://i.example/prod.jpg"/>'), "https://s.example/p/1");
    expect(out).toEqual({ url: "https://i.example/prod.jpg", w: null, h: null });
  });

  it("reads JSON-LD Product image arrays and objects", () => {
    const jsonld = JSON.stringify({
      "@type": "Product",
      image: ["/small.jpg", "https://cdn.example/big.webp"],
    });
    const out = extractFromHtml(html(`<script type="application/ld+json">${jsonld}</script>`), "https://s.example/p/1");
    expect(out?.url).toBe("https://s.example/small.jpg");
  });

  it("ignores malformed JSON-LD and missing metadata", () => {
    expect(extractFromHtml(html('<script type="application/ld+json">{bad</script>'), "https://s.example/1")).toBeUndefined();
    expect(extractFromHtml(html(), "https://s.example/1")).toBeUndefined();
  });

  it("rejects og:image that is a logo or tracking pixel", () => {
    expect(extractFromHtml(html('<meta property="og:image" content="https://s.example/logo.png"/>'), "https://s.example/1")).toBeUndefined();
  });
});
