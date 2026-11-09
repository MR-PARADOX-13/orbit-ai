/* Product identity — canonical, stable identification of a product.
   Identity is based on brand + model + variant (RAM/storage) + generation.
   Different storage/RAM variants get different IDs. Similar names with
   different generations remain separate. Never merges distinct products.
*/

import type { ProductSpec } from "@/lib/products/schema";

/** Canonical product identity. Stable across sources and time. */
export interface ProductIdentity {
  brand: string;                    // normalized brand, e.g. "Xiaomi"
  model: string;                    // normalized model, e.g. "Redmi 13C"
  variant: string | null;           // e.g. "128GB 4GB", "256GB 8GB"
  ramGb: number | null;
  storageGb: number | null;
  generation: number | null;        // e.g. 13 for Redmi 13C, 2022 for iPhone SE
  canonicalId: string;              // deterministic hash: brand|model|variant
}

/** Build a ProductIdentity from any product-shaped record. */
export function computeProductIdentity(
  brand: string,
  model: string,
  specs: ProductSpec[],
): ProductIdentity {
  const normBrand = normalizeBrand(brand);
  const normModel = normalizeModel(model);
  const variant = extractVariant(specs);
  const ramGb = extractRamGb(specs);
  const storageGb = extractStorageGb(specs);
  const generation = extractGeneration(normModel);

  return {
    brand: normBrand,
    model: normModel,
    variant,
    ramGb,
    storageGb,
    generation,
    canonicalId: computeCanonicalId(normBrand, normModel, variant),
  };
}

/** Deterministic canonical ID from brand + model + variant.
   Same inputs always produce the same ID. Different variants → different IDs.
*/
export function computeCanonicalId(
  brand: string,
  model: string,
  variant: string | null,
): string {
  const base = `${brand.toLowerCase().replace(/\s+/g, "")}|${model.toLowerCase().replace(/\s+/g, "")}|${variant ?? "no-variant"}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < base.length; i++) {
    h ^= base.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `pid_${(h >>> 0).toString(36)}`;
}

/** True when two identities refer to the same product (any variant). */
export function areSameProduct(a: ProductIdentity, b: ProductIdentity): boolean {
  return a.canonicalId === b.canonicalId;
}

/** True when two identities refer to the exact same variant (RAM+storage). */
export function areSameVariant(a: ProductIdentity, b: ProductIdentity): boolean {
  return (
    a.canonicalId === b.canonicalId &&
    a.ramGb === b.ramGb &&
    a.storageGb === b.storageGb
  );
}

/* ── Helpers ───────────────────────────────────────────────────────── */

function normalizeBrand(b: string): string {
  return b.trim()
    .replace(/\s+/g, " ")
    .replace(/^(\w)(.*)$/, (c, first, rest) => first.toUpperCase() + rest.toLowerCase());
}

function normalizeModel(m: string): string {
  return m.trim().replace(/\s+/g, " ");
}

function extractVariant(specs: ProductSpec[]): string | null {
  const ram = extractRamGb(specs);
  const storage = extractStorageGb(specs);
  if (ram === null && storage === null) return null;
  return `${storage ?? "?"}GB ${ram ?? "?"}GB`;
}

function extractRamGb(specs: ProductSpec[]): number | null {
  for (const s of specs) {
    if (s.key.toLowerCase() === "ram") {
      const m = s.value.match(/(\d+)\s*gb/i);
      if (m) return Number(m[1]);
    }
  }
  return null;
}

function extractStorageGb(specs: ProductSpec[]): number | null {
  for (const s of specs) {
    if (s.key.toLowerCase() === "storage") {
      const m = s.value.match(/(\d+)\s*(gb|tb)/i);
      if (!m) continue;
      const n = Number(m[1]);
      const unit = m[2]?.toLowerCase();
      return unit === "tb" ? n * 1024 : n;
    }
  }
  return null;
}

function extractGeneration(model: string): number | null {
  // Match patterns like "Redmi 13C", "Galaxy S24", "iPhone SE (2022)"
  const m = model.match(/(?:(\d{1,2})[A-Za-z]?\b)|(?:\((\d{4})\))|(?:SE\s*(?:\(?)(\d{4})\)?)/i);
  if (!m) return null;
  if (m[2]) return Number(m[2]); // year in parens
  if (m[3]) return Number(m[3]); // SE year
  if (m[1]) return Number(m[1]); // generation number
  return null;
}

/** Source quality ranking — higher = more trustworthy. */
export type SourceTier = "manufacturer" | "retailer" | "review" | "comparison" | "snippet";

export const SOURCE_TIER_RANK: Record<SourceTier, number> = {
  manufacturer: 5,
  retailer: 4,
  review: 3,
  comparison: 2,
  snippet: 1,
};

export function classifySource(url: string | null): SourceTier {
  if (!url) return "snippet";
  const host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();

  // Manufacturer domains / official brand pages
  const manufacturerDomains = [
    "xiaomi.com", "samsung.com", "apple.com", "oneplus.com", "realme.com",
    "nothing.tech", "motorola.com", "nokia.com", "sony.com", "oppo.com",
    "vivo.com", "google.com",
  ];
  if (manufacturerDomains.some((d) => host === d || host.endsWith(`.${d}`))) {
    return "manufacturer";
  }

  // Retailer domains
  const retailerDomains = [
    "amazon.com", "amazon.in", "flipkart.com", "croma.com", "reliancedigital.com",
    "vijaysales.com", "amazon.in",
  ];
  if (retailerDomains.some((d) => host === d || host.endsWith(`.${d}`))) {
    return "retailer";
  }

  // Review sites
  const reviewIndicators = [
    "91mobiles.com", "mysmartprice.com", "smartprix.com", "gsmarena.com",
    "phonearena.com", "techradar.com", "cnet.com", "theverge.com",
    "androidauthority.com", "notebookcheck.net", "digit.in", "gadgets360.com",
  ];
  if (reviewIndicators.some((d) => host === d || host.endsWith(`.${d}`))) {
    return "review";
  }

  // Comparison sites
  if (/compare|price|spec/.test(host)) return "comparison";

  return "snippet";
}

export function sourceTierRank(tier: SourceTier): number {
  return SOURCE_TIER_RANK[tier];
}
