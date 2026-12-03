import { describe, it, expect } from "vitest";
import {
  parsePlan,
  parseDiscovery,
  parsePrice,
  parseReviews,
  parseRanking,
  parseEvidence,
} from "@/lib/agents/schemas";

describe("parsePlan", () => {
  it("parses a full plan", () => {
    const p = parsePlan(
      JSON.stringify({
        intent: "shopping_request",
        needPriceComparison: true,
        needReviewAnalysis: true,
        useDiscoveryAgent: true,
        brief: "laptop under budget",
      }),
    );
    expect(p.intent).toBe("shopping_request");
    expect(p.needPriceComparison).toBe(true);
    expect(p.brief).toBe("laptop under budget");
  });

  it("defaults unknown intents and coerces flags", () => {
    const p = parsePlan(JSON.stringify({ intent: "nonsense", other: 1 }));
    expect(p.intent).toBe("general_shopping_advice");
    expect(p.needPriceComparison).toBe(false);
  });

  it("throws on non-object payloads", () => {
    expect(() => parsePlan("[1,2]")).toThrow();
    expect(() => parsePlan("nope")).toThrow();
  });
});

describe("parseDiscovery", () => {
  it("coerces lists and keeps bounded strings", () => {
    const d = parseDiscovery(
      JSON.stringify({
        requirements: ["16 GB RAM", 3, "i5-class CPU"],
        preferences: ["lightweight"],
        budget: "₹80,000",
        category: "laptop",
      }),
    );
    expect(d.requirements).toEqual(["16 GB RAM", "i5-class CPU"]);
    expect(d.budget).toBe("₹80,000");
    expect(d.category).toBe("laptop");
  });

  it("falls back to a default category", () => {
    const d = parseDiscovery("{}");
    expect(d.category).toBe("general");
    expect(d.requirements).toEqual([]);
  });
});

describe("parsePrice", () => {
  it("heuristic mode forbids live claims", () => {
    const p = parsePrice(
      JSON.stringify({
        mode: "heuristic_checklist",
        findings: [{ product: "x", price: "(sample)", isLive: true }],
        guidance: ["check budget"],
      }),
    );
    expect(p.findings[0].isLive).toBe(false);
  });

  it("accepts live_data findings only in live mode", () => {
    const p = parsePrice(
      JSON.stringify({
        mode: "live_data",
        findings: [{ product: "iPhone 16", price: "₹79,900", vendor: "Flipkart", isLive: true }],
      }),
    );
    expect(p.mode).toBe("live_data");
    expect(p.findings[0].isLive).toBe(true);
  });
});

describe("parseReviews", () => {
  it("bounds pros/cons", () => {
    const r = parseReviews(
      JSON.stringify({ mode: "heuristic_checklist", pros: ["long battery", "good keyboard"], cons: [] }),
    );
    expect(r.pros).toHaveLength(2);
    expect(r.cons).toEqual([]);
  });
});

describe("parseRanking", () => {
  it("caps at 3 items and re-ranks missing ranks", () => {
    const raw = {
      mode: "heuristic_checklist",
      items: [
        { rank: 2, title: "A", why: "a", caution: "" },
        { title: "B", why: "b", caution: "c" },
      ],
    };
    const r = parseRanking(JSON.stringify(raw));
    expect(r.items[0].rank).toBe(2);
    expect(r.items[1].rank).toBe(2); // missing rank falls back to position + 1
    expect(r.items).toHaveLength(2);
  });

  it("defaults missing item titles", () => {
    const r = parseRanking(JSON.stringify({ items: [{}] }));
    expect(r.items[0].title).toBe("Candidate");
  });
});

describe("parseEvidence", () => {
  it("maps unknown verdicts to partial", () => {
    const e = parseEvidence(JSON.stringify({ verdict: "ridiculous", flags: ["price unverifiable"] }));
    expect(e.verdict).toBe("partial");
    expect(e.flags).toEqual(["price unverifiable"]);
  });

  it("keeps supported verdicts", () => {
    const e = parseEvidence(JSON.stringify({ verdict: "supported", flags: [] }));
    expect(e.verdict).toBe("supported");
  });
});
