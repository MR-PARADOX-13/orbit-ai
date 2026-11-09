import { describe, it, expect } from "vitest";
import {
  computeFieldEvidence,
  computeOverallEvidence,
  buildProductEvidence,
  mergeEvidence,
  isEvidenceStale,
  type FieldEvidence,
  EVIDENCE_STALE_MS,
} from "@/lib/products/evidence";
import { type SourceTier } from "@/lib/products/product-identity";

const obs = (sourceUrl: string, value: string, tier: SourceTier, observedAt?: string) => ({
  sourceUrl,
  value,
  sourceTier: tier,
  observedAt: observedAt ?? new Date().toISOString(),
});

describe("evidence — computeFieldEvidence", () => {
  it("returns UNVERIFIED with no observations", () => {
    const result = computeFieldEvidence("price", []);
    expect(result.level).toBe("UNVERIFIED");
    expect(result.sources).toEqual([]);
    expect(result.confidence).toBe(0);
  });

  it("returns VERIFIED for single manufacturer source", () => {
    const result = computeFieldEvidence("price", [
      obs("https://www.xiaomi.com/product/1", "₹9,245", "manufacturer"),
    ]);
    expect(result.level).toBe("VERIFIED");
    expect(result.confidence).toBeGreaterThan(0);
  });

  it("returns VERIFIED for two agreeing retailer sources", () => {
    const result = computeFieldEvidence("price", [
      obs("https://www.flipkart.com/p/1", "₹9,245", "retailer"),
      obs("https://www.amazon.in/p/1", "₹9,245", "retailer"),
    ]);
    expect(result.level).toBe("VERIFIED");
  });

  it("returns CONFLICTING for disagreeing sources", () => {
    const result = computeFieldEvidence("price", [
      obs("https://www.flipkart.com/p/1", "₹9,245", "retailer"),
      obs("https://www.amazon.in/p/1", "₹9,999", "retailer"),
    ]);
    expect(result.level).toBe("CONFLICTING");
  });

  it("returns PARTIALLY_VERIFIED for single retailer source", () => {
    const result = computeFieldEvidence("price", [
      obs("https://www.flipkart.com/p/1", "₹9,245", "retailer"),
    ]);
    expect(result.level).toBe("PARTIALLY_VERIFIED");
  });

  it("tracks sources and values", () => {
    const result = computeFieldEvidence("price", [
      obs("https://www.flipkart.com/p/1", "₹9,245", "retailer"),
    ]);
    expect(result.sources).toContain("https://www.flipkart.com/p/1");
    expect(result.values).toContain("₹9,245");
    expect(result.lastVerifiedAt).toBeTruthy();
  });

  it("higher confidence for manufacturer + multiple sources", () => {
    const single = computeFieldEvidence("price", [
      obs("https://www.xiaomi.com/product/1", "₹9,245", "manufacturer"),
    ]);
    const multiple = computeFieldEvidence("price", [
      obs("https://www.xiaomi.com/product/1", "₹9,245", "manufacturer"),
      obs("https://www.flipkart.com/p/1", "₹9,245", "retailer"),
    ]);
    expect(multiple.confidence).toBeGreaterThan(single.confidence);
  });
});

describe("evidence — computeOverallEvidence", () => {
  it("returns UNVERIFIED for empty fields", () => {
    expect(computeOverallEvidence({})).toBe("UNVERIFIED");
  });

  it("returns CONFLICTING when any field conflicts", () => {
    const fields: Record<string, FieldEvidence> = {
      price: { level: "CONFLICTING", sources: [], values: [], lastVerifiedAt: "", confidence: 0 },
      specs: { level: "VERIFIED", sources: [], values: [], lastVerifiedAt: "", confidence: 0 },
    };
    expect(computeOverallEvidence(fields)).toBe("CONFLICTING");
  });

  it("returns VERIFIED when all fields verified", () => {
    const fields: Record<string, FieldEvidence> = {
      price: { level: "VERIFIED", sources: [], values: [], lastVerifiedAt: "", confidence: 0 },
      specs: { level: "VERIFIED", sources: [], values: [], lastVerifiedAt: "", confidence: 0 },
    };
    expect(computeOverallEvidence(fields)).toBe("VERIFIED");
  });

  it("returns PARTIALLY_VERIFIED for mixed verified + partial", () => {
    const fields: Record<string, FieldEvidence> = {
      price: { level: "VERIFIED", sources: [], values: [], lastVerifiedAt: "", confidence: 0 },
      specs: { level: "PARTIALLY_VERIFIED", sources: [], values: [], lastVerifiedAt: "", confidence: 0 },
    };
    expect(computeOverallEvidence(fields)).toBe("PARTIALLY_VERIFIED");
  });

  it("returns STALE when all stale and no verified/partial", () => {
    const fields: Record<string, FieldEvidence> = {
      price: { level: "STALE", sources: [], values: [], lastVerifiedAt: "", confidence: 0 },
      specs: { level: "STALE", sources: [], values: [], lastVerifiedAt: "", confidence: 0 },
    };
    expect(computeOverallEvidence(fields)).toBe("STALE");
  });
});

describe("evidence — buildProductEvidence", () => {
  it("builds evidence from field observations", () => {
    const result = buildProductEvidence("pid_abc123", {
      price: [
        obs("https://www.flipkart.com/p/1", "₹9,245", "retailer"),
        obs("https://www.amazon.in/p/1", "₹9,245", "retailer"),
      ],
      specs: [
        obs("https://www.xiaomi.com/product/1", "4 GB RAM", "manufacturer"),
      ],
    });
    expect(result.productId).toBe("pid_abc123");
    expect(result.fields.price.level).toBe("VERIFIED");
    expect(result.fields.specs.level).toBe("VERIFIED");
    expect(result.lastUpdatedAt).toBeTruthy();
  });
});

describe("evidence — mergeEvidence", () => {
  it("merges evidence from two sources", () => {
    const existing = buildProductEvidence("pid_abc123", {
      price: [obs("https://www.flipkart.com/p/1", "₹9,245", "retailer")],
    });
    const update = buildProductEvidence("pid_abc123", {
      price: [obs("https://www.amazon.in/p/1", "₹9,245", "retailer")],
    });
    const merged = mergeEvidence(existing, update);
    expect(merged.fields.price.sources.length).toBe(2);
    expect(merged.fields.price.level).toBe("VERIFIED");
  });

  it("preserves existing fields when update has none", () => {
    const existing = buildProductEvidence("pid_abc123", {
      price: [obs("https://www.flipkart.com/p/1", "₹9,245", "retailer")],
    });
    const update = buildProductEvidence("pid_abc123", {});
    const merged = mergeEvidence(existing, update);
    expect(merged.fields.price.level).toBe("PARTIALLY_VERIFIED");
  });
});

describe("evidence — isEvidenceStale", () => {
  it("returns true for old timestamps", () => {
    const old = new Date(Date.now() - EVIDENCE_STALE_MS - 1000).toISOString();
    expect(isEvidenceStale(old)).toBe(true);
  });

  it("returns false for recent timestamps", () => {
    const recent = new Date(Date.now() - 1000).toISOString();
    expect(isEvidenceStale(recent)).toBe(false);
  });

  it("returns true for invalid timestamps", () => {
    expect(isEvidenceStale("not-a-date")).toBe(true);
  });
});

describe("evidence — EVIDENCE_STALE_MS", () => {
  it("is 7 days", () => {
    expect(EVIDENCE_STALE_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });
});
