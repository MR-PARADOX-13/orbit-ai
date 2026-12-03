import { describe, it, expect } from "vitest";
import { evidenceSelfAudit, evidenceGate } from "@/lib/agents/evidence-agent";
import type { Bundle } from "@/lib/agents/orchestrator-flow";

const mockBundle: Bundle = {
  plan: { intent: "shopping_request", needPriceComparison: true, needReviewAnalysis: false, useDiscoveryAgent: true, brief: "laptop under budget" },
  discovery: { requirements: ["16 GB RAM", "i5 CPU"], preferences: ["lightweight"], budget: "₹80,000", category: "laptop" },
  price: { mode: "heuristic_checklist", findings: [], guidance: ["Check budget"] },
  reviews: { mode: "heuristic_checklist", pros: [], cons: [], guidance: ["Read reviews"] },
  ranking: { mode: "heuristic_checklist", items: [] },
  webLeads: [],
};

const rankingWithCaveats = {
  items: [
    { title: "Mid-range laptop", why: "Good for coding", caution: "Price not verified; check current offers." },
    { title: "Gaming laptop", why: "Strong GPU", caution: "Heavy; battery life limited." },
  ],
};

const rankingWithoutCaveats = {
  items: [
    { title: "Mid-range laptop", why: "Best overall for coding", caution: "" },
    { title: "Gaming laptop", why: "Guaranteed best performance", caution: "Minor fan noise." },
  ],
};

const rankingOverclaim = {
  items: [
    { title: "Mid-range laptop", why: "Lowest price on market", caution: "Check availability." },
    { title: "Gaming laptop", why: "In stock now", caution: "Limited units." },
  ],
};

describe("evidenceSelfAudit", () => {
  it("returns supported when all items have caveats and no overclaim", () => {
    const result = evidenceSelfAudit(mockBundle, rankingWithCaveats);
    expect(result.verdict).toBe("supported");
    expect(result.flags.length).toBeGreaterThan(0);
  });

  it("returns unsupported when items lack caveats", () => {
    const result = evidenceSelfAudit(mockBundle, rankingWithoutCaveats);
    expect(result.verdict).toBe("unsupported");
  });

  it("returns partial when overclaim risk detected", () => {
    const result = evidenceSelfAudit(mockBundle, rankingOverclaim);
    expect(result.verdict).toBe("partial");
  });

  it("flags are derived from evidenceGate", () => {
    const result = evidenceSelfAudit(mockBundle, rankingWithCaveats);
    expect(result.flags[0]).toContain("heuristic checklist");
  });
});

describe("evidenceGate", () => {
  it("detects overclaim risk with 'best overall' and 'guaranteed'", () => {
    const bundle = { ...mockBundle, price: { mode: "heuristic_checklist" as const, findings: [], guidance: [] } };
    const gate = evidenceGate(bundle, rankingWithoutCaveats);
    expect(gate).toContain("verified market facts");
  });

  it("detects missing caveats", () => {
    const bundle = { ...mockBundle, price: { mode: "heuristic_checklist" as const, findings: [], guidance: [] } };
    const gate = evidenceGate(bundle, rankingWithoutCaveats);
    expect(gate).toContain("missing caution");
  });
});