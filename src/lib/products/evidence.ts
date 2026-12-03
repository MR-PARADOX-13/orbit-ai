/* Evidence verification — per-field evidence tracking for product candidates.
   Evidence levels:
   - VERIFIED: supported by trustworthy primary or independently corroborated evidence
   - PARTIALLY_VERIFIED: some fields supported, others uncertain
   - UNVERIFIED: insufficient evidence
   - CONFLICTING: sources disagree
   - STALE: previously supported information no longer fresh enough

   Evidence is tracked per-field (price, specs, availability, etc.) — a product
   may have verified specifications but an unverified price.
*/

import { sourceTierRank, type SourceTier, classifySource, SOURCE_TIER_RANK } from "@/lib/products/product-identity";

export type EvidenceLevel = "VERIFIED" | "PARTIALLY_VERIFIED" | "UNVERIFIED" | "CONFLICTING" | "STALE";

/** Evidence for a single field (e.g. price, display, battery). */
export interface FieldEvidence {
  level: EvidenceLevel;
  sources: string[];           // source URLs supporting this field
  values: string[];            // observed values from each source
  lastVerifiedAt: string;      // ISO timestamp
  confidence: number;          // 0-1, based on source tier and agreement
}

/** Evidence summary for a complete product. */
export interface ProductEvidence {
  productId: string;
  fields: Record<string, FieldEvidence>;   // keyed by field name
  overallLevel: EvidenceLevel;
  lastUpdatedAt: string;
}

/** Maximum age (ms) before evidence is considered stale. */
export const EVIDENCE_STALE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/** Is evidence stale enough to warrant re-verification? */
export function isEvidenceStale(lastVerifiedAt: string): boolean {
  const observed = new Date(lastVerifiedAt).getTime();
  if (!Number.isFinite(observed)) return true;
  return Date.now() - observed > EVIDENCE_STALE_MS;
}

/** Compute evidence level for a single field from multiple sources.
   - VERIFIED: ≥2 sources agree, at least one manufacturer/retailer
   - PARTIALLY_VERIFIED: ≥1 source, single source or mixed agreement
   - UNVERIFIED: no sources
   - CONFLICTING: ≥2 sources disagree on value
*/
export function computeFieldEvidence(
  fieldName: string,
  observations: Array<{ sourceUrl: string; value: string; sourceTier: SourceTier; observedAt: string }>,
): FieldEvidence {
  const now = new Date().toISOString();
  const sources = observations.map((o) => o.sourceUrl);
  const values = observations.map((o) => o.value);
  const lastVerifiedAt = observations.length
    ? observations.reduce((latest, o) => (o.observedAt > latest ? o.observedAt : latest), observations[0].observedAt)
    : now;

  if (observations.length === 0) {
    return {
      level: "UNVERIFIED",
      sources: [],
      values: [],
      lastVerifiedAt: now,
      confidence: 0,
    };
  }

  // Check for conflicts: different values from sources
  const uniqueValues = [...new Set(values)];
  const hasConflict = uniqueValues.length > 1;

  // Best source tier among observations
  const bestTier = observations.reduce(
    (max, o) => Math.max(max, sourceTierRank(o.sourceTier)),
    0,
  );
  const bestTierName = Object.entries(SOURCE_TIER_RANK).find(([, v]) => v === bestTier)?.[0] as SourceTier | undefined;

  // Confidence: based on source tier, count, and agreement
  let confidence = 0;
  if (bestTierName === "manufacturer") confidence += 40;
  else if (bestTierName === "retailer") confidence += 30;
  else if (bestTierName === "review") confidence += 20;
  else if (bestTierName === "comparison") confidence += 10;
  else confidence += 5;

  confidence += Math.min(observations.length * 10, 30); // up to +30 for multiple sources
  if (!hasConflict) confidence += 20; // agreement bonus
  confidence = Math.min(confidence, 100);

  // Determine level
  let level: EvidenceLevel;
  if (hasConflict) {
    level = "CONFLICTING";
  } else if (observations.length >= 2 && bestTierName === "manufacturer") {
    level = "VERIFIED";
  } else if (observations.length >= 2 && (bestTierName === "retailer" || bestTierName === "review")) {
    level = "VERIFIED";
  } else if (observations.length === 1 && bestTierName === "manufacturer") {
    level = "VERIFIED";
  } else if (observations.length >= 1) {
    level = "PARTIALLY_VERIFIED";
  } else {
    level = "UNVERIFIED";
  }

  return {
    level,
    sources,
    values: uniqueValues,
    lastVerifiedAt,
    confidence,
  };
}

/** Compute overall evidence level from per-field evidence. */
export function computeOverallEvidence(fields: Record<string, FieldEvidence>): EvidenceLevel {
  const levels = Object.values(fields).map((f) => f.level);
  if (levels.length === 0) return "UNVERIFIED";

  const hasConflict = levels.includes("CONFLICTING");

  if (hasConflict) return "CONFLICTING";
  if (levels.every((l) => l === "STALE")) return "STALE";
  if (levels.every((l) => l === "VERIFIED")) return "VERIFIED";
  if (levels.every((l) => l === "UNVERIFIED")) return "UNVERIFIED";
  return "PARTIALLY_VERIFIED";
}

/** Build a ProductEvidence from per-field observations. */
export function buildProductEvidence(
  productId: string,
  fieldObservations: Record<string, Array<{ sourceUrl: string; value: string; sourceTier: SourceTier; observedAt: string }>>,
): ProductEvidence {
  const fields: Record<string, FieldEvidence> = {};
  for (const [fieldName, observations] of Object.entries(fieldObservations)) {
    fields[fieldName] = computeFieldEvidence(fieldName, observations);
  }

  return {
    productId,
    fields,
    overallLevel: computeOverallEvidence(fields),
    lastUpdatedAt: new Date().toISOString(),
  };
}

/** Merge new evidence into existing evidence. Newer observations take precedence
   for stale fields; conflicts are preserved. */
export function mergeEvidence(existing: ProductEvidence, update: ProductEvidence): ProductEvidence {
  const mergedFields: Record<string, FieldEvidence> = { ...existing.fields };

  for (const [fieldName, newEvidence] of Object.entries(update.fields)) {
    const existingField = mergedFields[fieldName];
    if (!existingField) {
      mergedFields[fieldName] = newEvidence;
      continue;
    }

    // Merge sources and values, deduplicating
    const combined = observationsFromFields(existingField, newEvidence);
    mergedFields[fieldName] = computeFieldEvidence(fieldName, combined);
  }

  return {
    productId: existing.productId,
    fields: mergedFields,
    overallLevel: computeOverallEvidence(mergedFields),
    lastUpdatedAt: new Date().toISOString(),
  };
}

function observationsFromFields(
  existing: FieldEvidence,
  update: FieldEvidence,
): Array<{ sourceUrl: string; value: string; sourceTier: SourceTier; observedAt: string }> {
  const obs: Array<{ sourceUrl: string; value: string; sourceTier: SourceTier; observedAt: string }> = [];
  for (let i = 0; i < existing.sources.length; i++) {
    obs.push({
      sourceUrl: existing.sources[i],
      value: existing.values[i] ?? "",
      sourceTier: classifySource(existing.sources[i]),
      observedAt: existing.lastVerifiedAt,
    });
  }
  for (let i = 0; i < update.sources.length; i++) {
    obs.push({
      sourceUrl: update.sources[i],
      value: update.values[i] ?? "",
      sourceTier: classifySource(update.sources[i]),
      observedAt: update.lastVerifiedAt,
    });
  }
  return obs;
}
