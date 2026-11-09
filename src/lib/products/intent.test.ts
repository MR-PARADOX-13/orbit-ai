import { describe, expect, it } from "vitest";
import { modelTokens, strictBudgetInr, gateProduct, prioritiesIn, type GateQuery } from "@/lib/products/intent";
import { normalizeProduct, type Product } from "@/lib/products/schema";
import type { ProductListing } from "@/lib/agents/product-source";

const row = (o: Partial<ProductListing>): ProductListing => ({
  title: "Some product",
  url: "https://retailer.example/x",
  price: "Price not verified",
  vendor: "retailer.example",
  isLive: true,
  snippet: "",
  retrievedAt: "2026-01-01T00:00:00.000Z",
  ...o,
});

describe("modelTokens", () => {
  it("extracts alphanumerical model tokens from the message", () => {
    expect(modelTokens("Sony WH-1000XM5 wireless noise cancelling headphones")).toEqual(["wh1000xm5"]);
    expect(modelTokens("iPhone 15 Pro")).toEqual(["iphone15pro"]);
    expect(modelTokens("quiet comfortable laptop")).toEqual([]);
  });

  it("ignores generic words and bare numbers", () => {
    expect(modelTokens("under 25,000 headphone")).toEqual([]);
    expect(modelTokens("I want the 2026 model")).toEqual([]);
  });
});

describe("strictBudgetInr", () => {
  it("parses strict limits in k/lakh/plain forms", () => {
    expect(strictBudgetInr("under ₹80,000")).toBe(80000);
    expect(strictBudgetInr("below 25k")).toBe(25000);
    expect(strictBudgetInr("upto Rs 1.2 lakh")).toBe(120000);
    expect(strictBudgetInr(undefined)).toBeNull();
    expect(strictBudgetInr("around 30,000")).toBeNull(); // not strict
    expect(strictBudgetInr("above ₹50,000")).toBeNull(); // not an upper limit
  });
});

describe("gateProduct hard constraints", () => {
  const q: GateQuery = { excluded: [], message: "Sony WH-1000XM5 wireless headphones under ₹30,000", budget: 30000, models: ["wh1000xm5"] };

  const p = (o: Partial<ProductListing>): Product =>
    normalizeProduct(
      row({ title: "Sony WH-1000XM5 Wireless Headphones", url: "https://x.example/sony-wh-1000xm5", price: "₹28,000", snippet: "₹28,000", ...o }),
      "tavily",
    );

  it("rejects an over-budget product when the budget is strict", () => {
    expect(gateProduct(p({ price: "₹34,990" }), q).reason).toMatch(/budget/i);
  });

  it("keeps an in-budget, right-model product", () => {
    expect(gateProduct(p({}), q).reason).toBeNull();
  });

  it("rejects a different model", () => {
    expect(gateProduct(p({ title: "Sony WH-1000XM4 Wireless Headphones", url: "https://x.example/sony-wh-1000xm4" }), q).reason).toMatch(/model/i);
  });

  it("allows a right-model variant with different colour/capacity suffixes", () => {
    expect(gateProduct(p({ title: "Sony WH-1000XM5 Wireless Headphones (Black)", url: "https://x.example/sony-wh-1000xm5-black" }), q).reason).toBeNull();
  });

  it("allows missing price under a strict budget — unverified badge stays honest, no hard claim", () => {
    expect(gateProduct(p({ price: "Price not verified" }), q).reason).toBeNull();
    const loose: GateQuery = { message: "Sony WH-1000XM5", budget: null, models: ["wh1000xm5"] };
    expect(gateProduct(p({ price: "Price not verified" }), loose).reason).toBeNull();
  });

  it("never rejects a product when no model token exists", () => {
    const q2: GateQuery = { message: "comfortable laptop", budget: 43000, models: [] };
    expect(gateProduct(p({ title: "Some laptop", url: "https://x.example/y" }), q2).reason).toBeNull();
  });
});

describe("prioritiesIn", () => {
  it("extracts priority words before the 'over' boundary", () => {
    expect(prioritiesIn("Re-rank me, prioritize battery life and Linux over GPU performance")).toContain("battery");
    expect(prioritiesIn("Re-rank me, prioritize battery life and Linux over GPU performance")).toContain("linux");
    expect(prioritiesIn("Re-rank me, prioritize battery life and Linux over GPU performance")).not.toContain("gpu");
  });
  it("handles prefer/priority phrasing", () => {
    expect(prioritiesIn("I prefer quiet operation")).toContain("quiet");
    expect(prioritiesIn("no priorities in this message")).toEqual([]);
  });
});
