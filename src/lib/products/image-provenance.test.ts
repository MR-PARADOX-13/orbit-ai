import { describe, it, expect } from "vitest";
import {
  classifyImageSource,
  imageSourceTierRank,
  sortImagesBySource,
  selectBestImage,
  isValidImageUrl,
  isPlaceholderImage,
  matchImageToProduct,
  buildProductImage,
  buildProductImages,
  createPlaceholderImage,
  type ProductImage,
} from "@/lib/products/image-provenance";

describe("image provenance — classifyImageSource", () => {
  it("classifies manufacturer domains", () => {
    expect(classifyImageSource("https://www.xiaomi.com/product/123")).toBe("manufacturer");
    expect(classifyImageSource("https://www.apple.com/iphone/")).toBe("manufacturer");
    expect(classifyImageSource("https://www.samsung.com/galaxy/")).toBe("manufacturer");
  });

  it("classifies retailer domains", () => {
    expect(classifyImageSource("https://www.flipkart.com/p/123")).toBe("retailer");
    expect(classifyImageSource("https://www.amazon.in/dp/B000")).toBe("retailer");
  });

  it("classifies review domains", () => {
    expect(classifyImageSource("https://www.gsmarena.com/review")).toBe("review");
    expect(classifyImageSource("https://www.91mobiles.com/phone")).toBe("review");
  });

  it("classifies unknown sources", () => {
    expect(classifyImageSource("https://some-random-blog.com/img")).toBe("unknown");
    expect(classifyImageSource("")).toBe("unknown");
  });
});

describe("image provenance — imageSourceTierRank", () => {
  it("ranks manufacturer highest", () => {
    expect(imageSourceTierRank("manufacturer")).toBe(4);
    expect(imageSourceTierRank("retailer")).toBe(3);
    expect(imageSourceTierRank("review")).toBe(2);
    expect(imageSourceTierRank("unknown")).toBe(1);
  });
});

describe("image provenance — sortImagesBySource", () => {
  it("sorts manufacturer images first", () => {
    const images: ProductImage[] = [
      { url: "a.jpg", sourceTier: "retailer", sourceUrl: "a.com", attribution: "A", matchedBy: [], confidence: 0.9, isPlaceholder: false },
      { url: "b.jpg", sourceTier: "manufacturer", sourceUrl: "b.com", attribution: "B", matchedBy: [], confidence: 0.5, isPlaceholder: false },
    ];
    const sorted = sortImagesBySource(images);
    expect(sorted[0].sourceTier).toBe("manufacturer");
    expect(sorted[1].sourceTier).toBe("retailer");
  });

  it("sorts by confidence within same tier", () => {
    const images: ProductImage[] = [
      { url: "a.jpg", sourceTier: "manufacturer", sourceUrl: "a.com", attribution: "A", matchedBy: [], confidence: 0.5, isPlaceholder: false },
      { url: "b.jpg", sourceTier: "manufacturer", sourceUrl: "b.com", attribution: "B", matchedBy: [], confidence: 0.9, isPlaceholder: false },
    ];
    const sorted = sortImagesBySource(images);
    expect(sorted[0].confidence).toBe(0.9);
    expect(sorted[1].confidence).toBe(0.5);
  });
});

describe("image provenance — selectBestImage", () => {
  it("returns best image", () => {
    const images: ProductImage[] = [
      { url: "a.jpg", sourceTier: "retailer", sourceUrl: "a.com", attribution: "A", matchedBy: [], confidence: 0.9, isPlaceholder: false },
      { url: "b.jpg", sourceTier: "manufacturer", sourceUrl: "b.com", attribution: "B", matchedBy: [], confidence: 0.5, isPlaceholder: false },
    ];
    const best = selectBestImage(images);
    expect(best?.url).toBe("b.jpg");
  });

  it("returns null for empty array", () => {
    expect(selectBestImage([])).toBeNull();
  });
});

describe("image provenance — isValidImageUrl", () => {
  it("accepts http/https URLs", () => {
    expect(isValidImageUrl("https://example.com/img.jpg")).toBe(true);
    expect(isValidImageUrl("http://example.com/img.jpg")).toBe(true);
  });

  it("rejects invalid URLs", () => {
    expect(isValidImageUrl("")).toBe(false);
    expect(isValidImageUrl("ftp://example.com/img.jpg")).toBe(false);
    expect(isValidImageUrl("not-a-url")).toBe(false);
  });
});

describe("image provenance — isPlaceholderImage", () => {
  it("detects placeholder images", () => {
    expect(isPlaceholderImage("https://example.com/placeholder.jpg")).toBe(true);
    expect(isPlaceholderImage("https://via.placeholder.com/150")).toBe(true);
    expect(isPlaceholderImage("https://dummyimage.com/150")).toBe(true);
  });

  it("accepts real images", () => {
    expect(isPlaceholderImage("https://www.xiaomi.com/product/img.jpg")).toBe(false);
    expect(isPlaceholderImage("https://www.flipkart.com/product/img.jpg")).toBe(false);
  });
});

describe("image provenance — matchImageToProduct", () => {
  it("matches brand in URL", () => {
    const result = matchImageToProduct(
      "https://www.xiaomi.com/images/redmi-13c.jpg",
      "https://www.xiaomi.com/product/redmi-13c",
      "Xiaomi Redmi 13C",
      "Xiaomi",
      "Redmi 13C",
    );
    expect(result.confidence).toBeGreaterThan(0.5);
    expect(result.reasons.length).toBeGreaterThan(0);
  });

  it("low confidence for unrelated image", () => {
    const result = matchImageToProduct(
      "https://random.com/abc123.jpg",
      "https://random.com/page",
      "Xiaomi Redmi 13C",
      "Xiaomi",
      "Redmi 13C",
    );
    expect(result.confidence).toBeLessThan(0.3);
  });
});

describe("image provenance — buildProductImage", () => {
  it("builds valid product image", () => {
    const img = buildProductImage(
      "https://www.xiaomi.com/images/redmi-13c.jpg",
      "https://www.xiaomi.com/product/redmi-13c",
      "Xiaomi Redmi 13C",
      "Xiaomi",
      "Redmi 13C",
    );
    expect(img).toBeDefined();
    expect(img?.sourceTier).toBe("manufacturer");
    expect(img?.confidence).toBeGreaterThan(0);
  });

  it("returns null for invalid URL", () => {
    const img = buildProductImage(
      "not-a-url",
      "https://example.com",
      "Product",
      "Brand",
      "Model",
    );
    expect(img).toBeNull();
  });

  it("returns null for placeholder URL", () => {
    const img = buildProductImage(
      "https://via.placeholder.com/150",
      "https://example.com",
      "Product",
      "Brand",
      "Model",
    );
    expect(img).toBeNull();
  });
});

describe("image provenance — buildProductImages", () => {
  it("builds and deduplicates images", () => {
    const images = buildProductImages(
      [
        { url: "https://www.xiaomi.com/img1.jpg", sourceUrl: "https://www.xiaomi.com/p" },
        { url: "https://www.xiaomi.com/img1.jpg", sourceUrl: "https://www.xiaomi.com/p" },
        { url: "https://www.flipkart.com/img2.jpg", sourceUrl: "https://www.flipkart.com/p" },
      ],
      "Xiaomi Redmi 13C",
      "Xiaomi",
      "Redmi 13C",
    );
    expect(images.length).toBe(2);
    expect(images[0].sourceTier).toBe("manufacturer");
  });

  it("returns empty array for no candidates", () => {
    const images = buildProductImages([], "Product", "Brand", "Model");
    expect(images).toEqual([]);
  });
});

describe("image provenance — createPlaceholderImage", () => {
  it("creates placeholder image", () => {
    const img = createPlaceholderImage();
    expect(img.isPlaceholder).toBe(true);
    expect(img.confidence).toBe(0);
    expect(img.url).toBe("");
  });
});
