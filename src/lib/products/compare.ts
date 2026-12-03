/* Product comparison — pure engine over normalized Products (no model calls).
   Misspelling-proof rule: values each product doesn't actually have are shown
   as "unavailable", never invented or compared as if equivalent. */

import type { Product } from "@/lib/products/schema";
import { scoreRank, type ScoreWeights } from "@/lib/products/scoring";

export interface CompareRow {
  attribute: string;
  values: (string | null)[];
}

export interface CompareResult {
  columns: { id: string; name: string; retailer: string | null }[];
  rows: CompareRow[];
  /** Attributes where the products genuinely differ, with a human note. */
  differences: { attribute: string; note: string }[];
  /** Winner for the user's stated use, with the why from scoring. */
  winner: { id: string; name: string; why: string } | null;
}

const ROWS: { attribute: string; get: (p: Product) => string | null }[] = [
  { attribute: "Price", get: (p) => (p.price ? p.price : p.priceVeracity === "unverified" ? "Price not verified" : null) },
  { attribute: "Retailer / source", get: (p) => p.retailer },
  { attribute: "Rating", get: (p) => (p.rating !== null ? `${p.rating}/5 (stated by source)` : null) },
  { attribute: "Review count", get: (p) => (p.reviewCount !== null ? String(p.reviewCount) : null) },
  { attribute: "Availability", get: (p) => (p.availability ? `${p.availability} (stated by source)` : null) },
  { attribute: "Last verified", get: (p) => p.lastVerifiedAt ?? null },
];

export function compareProducts(
  products: Product[],
  requirements: string[],
  budget: string | undefined,
  category: string,
  weights?: ScoreWeights,
): CompareResult {
  const ranked = scoreRank(products.slice(0, 4), requirements, budget, category, weights);
  const cols = ranked.map((r) => r.product);

  const rows: CompareRow[] = ROWS.map(({ attribute, get }) => ({
    attribute,
    values: cols.map((p) => get(p)),
  }));

  /* Spec rows: any spec key at least two of them share, or unique keys get their
     own row; missing values stay "unavailable". */
  const specKeys = new Set<string>();
  for (const p of cols) for (const s of p.specs) specKeys.add(s.key);
  for (const key of [...specKeys].sort()) {
    rows.push({ attribute: key, values: cols.map((p) => p.specs.find((s) => s.key === key)?.value ?? null) });
  }

  const differences: CompareResult["differences"] = [];
  for (const row of rows) {
    const present = row.values.filter(Boolean) as string[];
    if (present.length > 1 && new Set(present).size > 1) {
      /* Tie the difference to the user's stated needs when the attribute is
         one they named — otherwise the note stays factual. */
      const need = requirements.find((r) =>
        r.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 3).some((w) => row.attribute.toLowerCase().includes(w)),
      );
      differences.push(
        need
          ? { attribute: row.attribute, note: `${row.attribute} differs; you named "${need}", so this matters for your choice. "unavailable" rows are not treated as a difference.` }
          : { attribute: row.attribute, note: `${row.attribute} differs across the products; "unavailable" rows are not treated as a difference.` },
      );
    }
  }

  const top = ranked[0];
  const topFactor = top?.result.factors.slice().sort((a, b) => b.points / b.max - a.points / a.max)[0];
  return {
    columns: cols.map((p) => ({ id: p.id, name: p.name, retailer: p.retailer })),
    rows,
    differences,
    winner: top
      ? {
          id: top.product.id,
          name: top.product.name,
          why: `${topFactor ? `${topFactor.label}: ${topFactor.detail}` : "best overall fit"}${top.result.missing.length ? ` (unavailable for scoring: ${top.result.missing.join(", ")})` : ""}`,
        }
      : null,
  };
}
