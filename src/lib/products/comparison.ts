/* Product comparison engine — side-by-side comparison of 2-4 products.
   Compares exact model and variant, price status, specifications, performance,
   camera, battery, display, software support, strengths, weaknesses, value for
   money, evidence and source links.

   Does NOT declare a universal winner when products have different strengths.
   The final recommendation depends on the user's actual priorities.
*/

import type { Product } from "@/lib/products/schema";
import type { ProductIdentity } from "@/lib/products/product-identity";
import type { PriceResolution } from "@/lib/products/price-intelligence";
import type { EvidenceLevel } from "@/lib/products/evidence";
import type { Priority } from "@/lib/products/curated-types";

/** Individual product entry in a comparison. */
export interface ComparisonProduct {
  id: string;
  name: string;
  brand: string | null;
  model: string | null;
  variant: string | null;
  identity: ProductIdentity | null;
  price: PriceResolution | null;
  evidence: EvidenceLevel | null;
  specs: Record<string, string>;
  strengths: Priority[];
  retailer: string | null;
  rating: number | null;
  reviewCount: number | null;
  availability: string | null;
  imageUrl: string | null;
  sourceUrl: string | null;
}

/** Side-by-side comparison result. */
export interface ComparisonResult {
  products: ComparisonProduct[];
  attributes: ComparisonAttribute[];
  winner: string | null; // null when no universal winner
  recommendation: string;
  summary: string;
}

/** A single attribute compared across products. */
export interface ComparisonAttribute {
  name: string;
  category: "display" | "camera" | "battery" | "performance" | "storage" | "other";
  values: Record<string, string>; // productId -> value
  best: string | null; // productId of best value, null when tie/unclear
}

/** Comparison input. */
export interface ComparisonInput {
  products: Product[];
  identities: Record<string, ProductIdentity>;
  priceResolutions: Record<string, PriceResolution>;
  evidenceLevels: Record<string, EvidenceLevel>;
  priorities: Priority[];
}

/** Compare 2-4 products side by side. */
export function compareProducts(
  input: ComparisonInput,
): ComparisonResult {
  const { products, identities, priceResolutions, evidenceLevels, priorities } = input;

  if (products.length < 2 || products.length > 4) {
    throw new Error("Comparison requires 2-4 products");
  }

  // Build comparison product entries
  const compProducts: ComparisonProduct[] = products.map((p) => {
    const identity = identities[p.id];
    const price = priceResolutions[p.id];
    const evidence = evidenceLevels[p.id];

    return {
      id: p.id,
      name: `${p.brand ?? "Unknown"} ${identity?.model ?? p.name}`,
      brand: p.brand,
      model: identity?.model ?? null,
      variant: identity?.variant ?? null,
      identity,
      price,
      evidence,
      specs: Object.fromEntries(p.specs.map((s) => [s.key, s.value])),
      strengths: [], // strengths come from curated catalogue, not identity
      retailer: p.retailer,
      rating: p.rating,
      reviewCount: p.reviewCount,
      availability: p.availability,
      imageUrl: p.imageUrl,
      sourceUrl: p.sourceUrl,
    };
  });

  // Build attributes
  const attributes: ComparisonAttribute[] = [];

  // Display
  attributes.push(buildAttribute(
    "Display", "display",
    products,
    (p) => p.specs.find((s) => s.key.toLowerCase() === "display")?.value ?? "Not specified",
  ));

  // Camera
  attributes.push(buildAttribute(
    "Camera", "camera",
    products,
    (p) => p.specs.find((s) => s.key.toLowerCase().includes("camera"))?.value ?? "Not specified",
  ));

  // Battery
  attributes.push(buildAttribute(
    "Battery", "battery",
    products,
    (p) => p.specs.find((s) => s.key.toLowerCase() === "battery")?.value ?? "Not specified",
  ));

  // Performance (processor)
  attributes.push(buildAttribute(
    "Processor", "performance",
    products,
    (p) => p.specs.find((s) => s.key.toLowerCase() === "processor")?.value ?? "Not specified",
  ));

  // Storage
  attributes.push(buildAttribute(
    "Storage", "storage",
    products,
    (p) => p.specs.find((s) => s.key.toLowerCase() === "storage")?.value ?? "Not specified",
  ));

  // Price
  attributes.push(buildAttribute(
    "Price", "other",
    products,
    (p) => {
      const pr = priceResolutions[p.id];
      if (!pr || !pr.amount) return "Not verified";
      return `₹${pr.amount.toLocaleString("en-IN")}`;
    },
    (p) => {
      const pr = priceResolutions[p.id];
      return pr && pr.state === "verified" ? pr.amount : null;
    },
  ));

  // Rating
  attributes.push(buildAttribute(
    "Rating", "other",
    products,
    (p) => p.rating !== null ? `${p.rating}/5` : "Not rated",
    (p) => p.rating,
  ));

  // Determine winner based on priorities
  const winner = determineWinner(products, identities, priceResolutions, evidenceLevels, priorities);

  // Build recommendation
  const recommendation = buildRecommendation(products, winner, priorities, priceResolutions, evidenceLevels, identities);

  // Build summary
  const summary = buildSummary(products);

  return {
    products: compProducts,
    attributes,
    winner,
    recommendation,
    summary,
  };
}

/** Build a single comparison attribute. */
function buildAttribute(
  name: string,
  category: ComparisonAttribute["category"],
  products: Product[],
  valueFn: (p: Product) => string,
  valueFnNumeric?: (p: Product) => number | null,
): ComparisonAttribute {
  const values: Record<string, string> = {};
  let bestId: string | null = null;
  let bestValue: number | null = null;

  for (const p of products) {
    values[p.id] = valueFn(p);
    if (valueFnNumeric) {
      const v = valueFnNumeric(p);
      if (v !== null && (bestValue === null || v > bestValue)) {
        bestValue = v;
        bestId = p.id;
      }
    }
  }

  return { name, category, values, best: bestId };
}

/** Determine the winner based on user priorities.
   Returns null when no clear winner (products have different strengths).
*/
function determineWinner(
  products: Product[],
  identities: Record<string, ProductIdentity>,
  priceResolutions: Record<string, PriceResolution>,
  evidenceLevels: Record<string, EvidenceLevel>,
  priorities: Priority[],
): string | null {
  if (priorities.length === 0) return null;

  // Score each product based on priorities
  const scores: Record<string, number> = {};

  for (const p of products) {
    let score = 0;
    const price = priceResolutions[p.id];
    const evidence = evidenceLevels[p.id];

    // Priority-based scoring using identity strengths
    for (const priority of priorities) {
      // Check if product's specs suggest strength in this priority
      const specText = p.specs.map((s) => `${s.key} ${s.value}`).join(" ").toLowerCase();
      const hasStrength = priorityStrengthMatch(priority, specText);
      if (hasStrength) score += 2;
      if (evidence === "VERIFIED") score += 1;
      if (price && price.state === "verified") score += 1;
    }

    scores[p.id] = score;
  }

  // Find the max score
  const maxScore = Math.max(...Object.values(scores));
  const winners = Object.entries(scores)
    .filter(([, s]) => s === maxScore)
    .map(([id]) => id);

  // Only declare a winner if there's a clear single winner with score > 0
  if (winners.length === 1 && maxScore > 0) {
    return winners[0];
  }

  return null;
}

/** Check if a product's specs suggest strength in a given priority. */
function priorityStrengthMatch(priority: Priority, specText: string): boolean {
  const priorityKeywords: Record<Priority, string[]> = {
    camera: ["camera", "mp", "sensor", "oleis", "ultra-wide"],
    gaming: ["processor", "snapdragon", "dimensity", "helio", "gaming", "fps"],
    battery: ["mah", "battery", "charging"],
    performance: ["ram", "processor", "snapdragon", "dimensity", "ghz"],
    value: ["price", "affordable", "budget"],
  };
  const keywords = priorityKeywords[priority];
  return keywords.some((k) => specText.includes(k));
}

/** Build the recommendation text. */
function buildRecommendation(
  products: Product[],
  winner: string | null,
  priorities: Priority[],
  priceResolutions: Record<string, PriceResolution>,
  evidenceLevels: Record<string, EvidenceLevel>,
  identities: Record<string, ProductIdentity>,
): string {
  if (!winner) {
    if (priorities.length > 0) {
      return `No single winner — products have different strengths. Based on your priorities (${priorities.join(", ")}), consider which matters most to you.`;
    }
    return "No single winner — products have different strengths. Choose based on your specific needs.";
  }

  const winnerProduct = products.find((p) => p.id === winner);
  const price = priceResolutions[winner];
  const evidence = evidenceLevels[winner];
  const identity = identities[winner];

  const model = identity?.model ?? winnerProduct?.name;
  let rec = `Based on your priorities (${priorities.join(", ")}), the ${model} is the best match.`;
  if (price && price.state === "verified") {
    rec += ` Price verified at ₹${price.amount?.toLocaleString("en-IN") ?? "unknown"}.`;
  }
  if (evidence === "VERIFIED") {
    rec += " Specifications verified by source.";
  }

  return rec;
}

/** Build the summary text. */
function buildSummary(
  products: Product[],
): string {
  if (products.length === 2) {
    return `Comparing ${products[0].brand ?? "Unknown"} ${products[0].name} vs ${products[1].brand ?? "Unknown"} ${products[1].name}.`;
  }
  return `Comparing ${products.length} products across ${products.map((p) => p.brand ?? "Unknown").join(", ")}.`;
}
