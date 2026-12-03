/* Image provenance — image validation and source tracking.
   Prioritizes official manufacturer and retailer images, validates image
   relevance to the product, preserves attribution, and handles missing
   images gracefully. Never generates or fabricates product images.
*/

/** Image source quality ranking. */
export type ImageSourceTier =
  | "manufacturer"   // Official manufacturer website
  | "retailer"       // Official retailer product page
  | "review"         // Reputable review site
  | "unknown";       // Unverified source

const IMAGE_SOURCE_TIER_RANK: Record<ImageSourceTier, number> = {
  manufacturer: 4,
  retailer: 3,
  review: 2,
  unknown: 1,
};

/** Validated product image with provenance. */
export interface ProductImage {
  url: string;
  sourceTier: ImageSourceTier;
  sourceUrl: string;           // Page where image was found
  attribution: string;         // Human-readable attribution
  matchedBy: string[];         // How image was matched to product
  confidence: number;          // 0-1 confidence in image-product match
  isPlaceholder: boolean;      // true if this is a fallback placeholder
}

/** Classify image source by URL. */
export function classifyImageSource(url: string): ImageSourceTier {
  if (!url) return "unknown";
  try {
    const host = new URL(url).hostname.replace(/^www./, "").toLowerCase();

    // Manufacturer domains
    const manufacturerDomains = [
      "xiaomi.com", "samsung.com", "apple.com", "oneplus.com", "realme.com",
      "nothing.tech", "motorola.com", "nokia.com", "sony.com", "oppo.com",
      "vivo.com", "google.com", "huawei.com", "honor.com",
    ];
    if (manufacturerDomains.some((d) => host === d || host.endsWith(`.${d}`))) {
      return "manufacturer";
    }

    // Retailer domains
    const retailerDomains = [
      "amazon.com", "amazon.in", "flipkart.com", "croma.com",
      "reliancedigital.com", "vijaysales.com", "bestbuy.com",
      "target.com", "walmart.com",
    ];
    if (retailerDomains.some((d) => host === d || host.endsWith(`.${d}`))) {
      return "retailer";
    }

    // Review sites
    const reviewDomains = [
      "91mobiles.com", "mysmartprice.com", "smartprix.com", "gsmarena.com",
      "phonearena.com", "techradar.com", "cnet.com", "theverge.com",
      "androidauthority.com", "notebookcheck.net", "digit.in", "gadgets360.com",
    ];
    if (reviewDomains.some((d) => host === d || host.endsWith(`.${d}`))) {
      return "review";
    }

    return "unknown";
  } catch {
    return "unknown";
  }
}

/** Get tier rank for sorting. */
export function imageSourceTierRank(tier: ImageSourceTier): number {
  return IMAGE_SOURCE_TIER_RANK[tier];
}

/** Sort images by source quality (manufacturer first). */
export function sortImagesBySource(images: ProductImage[]): ProductImage[] {
  return [...images].sort((a, b) => {
    const rankA = imageSourceTierRank(a.sourceTier);
    const rankB = imageSourceTierRank(b.sourceTier);
    if (rankB !== rankA) return rankB - rankA;
    return b.confidence - a.confidence;
  });
}

/** Select the best image for a product.
   Prefers manufacturer images, then retailer, then review.
   Returns null if no usable image available.
*/
export function selectBestImage(images: ProductImage[]): ProductImage | null {
  const sorted = sortImagesBySource(images);
  return sorted[0] ?? null;
}

/** Validate that an image URL is well-formed and uses http/https. */
export function isValidImageUrl(url: string): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** Check if a URL looks like a placeholder or placeholder image. */
export function isPlaceholderImage(url: string): boolean {
  if (!url) return true;
  const placeholderPatterns = [
    /placeholder/,
    /example\.com/,
    /via\.placeholder/,
    /placehold\.it/,
    /dummyimage/,
    /image-not-found/,
    /no-image/,
  ];
  return placeholderPatterns.some((p) => p.test(url));
}

/** Match an image to a product using URL and content signals.
   Returns confidence score (0-1) and match reasons.
*/
export function matchImageToProduct(
  imageUrl: string,
  imageSourceUrl: string | null,
  productName: string,
  productBrand: string | null,
  productModel: string | null,
): { confidence: number; reasons: string[] } {
  let confidence = 0.1; // Base low confidence
  const reasons: string[] = [];

  const imageUrlLower = imageUrl.toLowerCase();
  const nameLower = productName.toLowerCase();
  const brandLower = (productBrand ?? "").toLowerCase();
  const modelLower = (productModel ?? "").toLowerCase();

  // Brand name in image URL
  if (brandLower && imageUrlLower.includes(brandLower)) {
    confidence += 0.3;
    reasons.push(`Brand "${brandLower}" in image URL`);
  }

  // Model name in image URL
  if (modelLower && imageUrlLower.includes(modelLower)) {
    confidence += 0.4;
    reasons.push(`Model "${modelLower}" in image URL`);
  }

  // Product name words in image URL
  const nameWords = nameLower.split(/\s+/).filter((w) => w.length > 3);
  const matchingWords = nameWords.filter((w) => imageUrlLower.includes(w));
  if (matchingWords.length > 0) {
    confidence += 0.2 * matchingWords.length;
    reasons.push(`Product name words in URL: ${matchingWords.join(", ")}`);
  }

  // Source URL contains product info
  if (imageSourceUrl) {
    const sourceLower = imageSourceUrl.toLowerCase();
    if (brandLower && sourceLower.includes(brandLower)) {
      confidence += 0.1;
      reasons.push(`Brand in source URL`);
    }
  }

  return {
    confidence: Math.min(confidence, 1.0),
    reasons,
  };
}

/** Build a ProductImage from a raw URL and source information. */
export function buildProductImage(
  url: string,
  sourceUrl: string | null,
  productName: string,
  productBrand: string | null,
  productModel: string | null,
): ProductImage | null {
  if (!isValidImageUrl(url)) return null;
  if (isPlaceholderImage(url)) return null;

  const sourceTier = classifyImageSource(url);
  const { confidence, reasons } = matchImageToProduct(
    url, sourceUrl, productName, productBrand, productModel,
  );

  return {
    url,
    sourceTier,
    sourceUrl: sourceUrl ?? url,
    attribution: sourceUrl ? new URL(sourceUrl).hostname : "Unknown source",
    matchedBy: reasons,
    confidence,
    isPlaceholder: false,
  };
}

/** Create a placeholder image when no real image is available. */
export function createPlaceholderImage(): ProductImage {
  return {
    url: "",
    sourceTier: "unknown",
    sourceUrl: "",
    attribution: "No image available",
    matchedBy: [],
    confidence: 0,
    isPlaceholder: true,
  };
}

/** Filter and validate a list of image URLs into ProductImage objects.
   Deduplicates by URL, sorts by source quality.
*/
export function buildProductImages(
  candidates: Array<{ url: string; sourceUrl?: string }>,
  productName: string,
  productBrand: string | null,
  productModel: string | null,
): ProductImage[] {
  const seen = new Set<string>();
  const images: ProductImage[] = [];

  for (const c of candidates) {
    if (!c.url || seen.has(c.url)) continue;
    seen.add(c.url);

    const img = buildProductImage(c.url, c.sourceUrl ?? null, productName, productBrand, productModel);
    if (img) images.push(img);
  }

  return sortImagesBySource(images);
}
