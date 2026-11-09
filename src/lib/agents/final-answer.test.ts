import { describe, it, expect } from "vitest";
import { fallbackMarkdown } from "@/lib/agents/final-answer";
import type { Bundle } from "@/lib/agents/orchestrator-flow";

const mockBundle: Bundle = {
  plan: { intent: "shopping_request", needPriceComparison: true, needReviewAnalysis: false, useDiscoveryAgent: true, brief: "laptop under budget" },
  discovery: { requirements: ["16 GB RAM", "i5 CPU"], preferences: ["lightweight"], budget: "₹80,000", category: "laptop" },
  price: { mode: "heuristic_checklist", findings: [], guidance: ["Check budget"] },
  reviews: { mode: "heuristic_checklist", pros: [], cons: [], guidance: ["Read reviews"] },
  ranking: { mode: "heuristic_checklist", items: [] },
  webLeads: [],
};

describe("fallbackMarkdown", () => {
  it("includes refinement hint when provided", () => {
    const hint = "Try a more specific search: 'Sony WH-1000XM5' — or name a retailer like 'Flipkart' or 'Amazon'.";
    const md = fallbackMarkdown(mockBundle, "Test note", hint);
    expect(md).toContain("**Tip:**");
    expect(md).toContain(hint);
  });

  it("works without refinement hint", () => {
    const md = fallbackMarkdown(mockBundle, "Test note");
    expect(md).not.toContain("**Tip:**");
    expect(md).toContain("Test note");
  });

  it("includes web banner when webLeads present", () => {
    const bundleWithLeads: Bundle = { ...mockBundle, webLeads: [{ title: "Test", url: "https://example.com", price: "Price not verified", vendor: "example", isLive: true }] };
    const md = fallbackMarkdown(bundleWithLeads);
    expect(md).toContain("web-discovered leads");
  });

  it("includes demo banner when no webLeads", () => {
    const md = fallbackMarkdown(mockBundle);
    expect(md).toContain("demo build");
  });
});