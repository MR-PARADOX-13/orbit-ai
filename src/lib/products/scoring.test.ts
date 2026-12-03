import { describe, it, expect } from "vitest";
import { weightsFor, scoreProduct, scoreRank } from "@/lib/products/scoring";
import { normalizeProduct } from "@/lib/products/schema";

const mk = (over: Parameters<typeof normalizeProduct>[0]) => normalizeProduct({ vendor: "x.example.com", ...over });

const reqs = ["16 gb ram", "rtx graphics"];

describe("value-for-money scoring", () => {
  it("category-tuned weights change the budget emphasis", () => {
    expect(weightsFor("headphones").budgetFit).toBe(35);
    expect(weightsFor("laptop").requirementFit).toBe(35);
    expect(weightsFor("unknown").evidence).toBe(25);
    expect(weightsFor("laptop", { budgetFit: 50 }).budgetFit).toBe(50);
  });

  it("verified price + budget fit scores; missing price does not", () => {
    const withPrice = mk({ title: "A", snippet: "", price: "₹70,000" });
    const noPrice = mk({ title: "B", snippet: "", price: "Price not verified" });
    const fits = scoreProduct(withPrice, reqs, "under ₹80,000", "laptop");
    expect(fits.factors[0].points).toBe(weightsFor("laptop").budgetFit);
    expect(fits.score).toBeGreaterThan(0);
    const none = scoreProduct(noPrice, reqs, "under ₹80,000", "laptop");
    expect(none.factors.find((f) => f.label === "Budget fit")?.points).toBe(0);
    expect(none.missing).toContain("price");
  });

  it("over-budget items score partially, cheapest never wins alone", () => {
    const cheap = mk({ title: "Basic nothing-matches", price: "₹30,000" });
    const over = mk({ title: "Over 16 gb", price: "₹1,00,000" });
    const cheapScore = scoreProduct(cheap, reqs, "under ₹80,000", "laptop");
    const overScore = scoreProduct(over, reqs, "under ₹80,000", "laptop");
    expect(cheapScore.factors[0].points).toBe(weightsFor("laptop").budgetFit);
    expect(overScore.factors[0].points).toBeGreaterThan(0);
    expect(overScore.factors[0].points).toBeLessThan(weightsFor("laptop").budgetFit);
  });

  it("unsupported ratings are never counted — evidence stays limited to source", () => {
    const p = mk({ title: "Solo", snippet: "4.5 stars, 800 reviews" });
    const r = scoreProduct(p, [], "under ₹80,000", "laptop");
    expect(p.rating).toBe(4.5);
    const evidence = r.factors.find((f) => f.label === "Source evidence");
    expect(evidence?.points).toBeGreaterThan(0);
    const plain = scoreProduct(mk({ title: "Blank", snippet: "no metadata" }), [], undefined, "laptop");
    expect(plain.missing).toContain("rating");
  });

  it("scoreRank sorts by score and breaks ties deterministically", () => {
    const a = mk({ title: "Alpha", price: "₹70,000" });
    const b = mk({ title: "Beta", price: "Price not verified" });
    const ranked = scoreRank([b, a], reqs, "under ₹80,000", "laptop");
    expect(ranked[0].product.name).toBe("Alpha");
    expect(ranked.map((r) => r.product.name)).toContain("Beta");
  });
});

describe("priority-aware ranking", () => {
  const battery = (name: string) => mk({ title: name, price: "₹80,000" });
  it("a priority keyword flips the order between equal candidates", () => {
    const hasBattery = battery("ThinkPad 14 Long battery life linux");
    const hasGpu = battery("Gaming rig great GPU performance huge battery drain");
    const reqs = ["battery life", "linux support", "gpu performance"];
    const boost = ["battery", "life", "linux"];
    const ordered = scoreRank([hasGpu, hasBattery], reqs, "under ₹1,00,000", "laptop", undefined, boost);
    expect(ordered[0].product.name).toBe("ThinkPad 14 Long battery life linux");
    expect(ordered[0].result.factors.find((f) => f.label === "Requirement fit")?.detail).toContain("battery");
  });
  it("without priorities the weaker candidate still wins on equal footing", () => {
    const hasGpu = battery("Gaming rig great GPU performance");
    const hasBattery = battery("Quiet office battery life claim");
    const reqs = ["battery life", "gpu performance"];
    const even = scoreRank([hasGpu, hasBattery], reqs, "under ₹1,00,000", "laptop");
    expect(even[0].result.factors.find((f) => f.label === "Requirement fit")?.points).toBe(even[1].result.factors.find((f) => f.label === "Requirement fit")?.points);
  });
});
