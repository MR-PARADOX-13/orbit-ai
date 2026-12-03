/* Tests for Specification Agent — normalized product requirements extraction. */

import { describe, it, expect } from "vitest";
import {
  extractBudgetInr,
  extractCurrency,
  extractCondition,
  extractIntendedUse,
  classifyCategory,
  extractModelTokens,
  extractPriorities,
  extractExclusions,
  ATTRIBUTE_MAP,
} from "@/lib/specification/schema";
import { parseSpecification } from "@/lib/specification/parser";
import { buildSpecification, fallbackSpecification } from "@/lib/specification/agent";

describe("specification schema utilities", () => {
  describe("extractBudgetInr", () => {
    it("parses strict INR budgets in various formats", () => {
      expect(extractBudgetInr("under ₹80,000")).toBe(80000);
      expect(extractBudgetInr("below 25k")).toBe(25000);
      expect(extractBudgetInr("upto Rs 1.2 lakh")).toBe(120000);
      expect(extractBudgetInr("max 50000")).toBe(50000);
      expect(extractBudgetInr("less than ₹30,000")).toBe(30000);
      expect(extractBudgetInr("at most 1 lakh")).toBe(100000);
    });

    it("returns null for non-strict or missing budgets", () => {
      expect(extractBudgetInr("around 30,000")).toBeNull();
      expect(extractBudgetInr("above ₹50,000")).toBeNull();
      expect(extractBudgetInr("budget is flexible")).toBeNull();
      expect(extractBudgetInr(undefined as unknown as string)).toBeNull();
      expect(extractBudgetInr("")).toBeNull();
    });
  });

  describe("extractCurrency", () => {
    it("detects currency from symbols and codes", () => {
      expect(extractCurrency("₹50,000")).toBe("INR");
      expect(extractCurrency("Rs 50,000")).toBe("INR");
      expect(extractCurrency("INR 50,000")).toBe("INR");
      expect(extractCurrency("$500")).toBe("USD");
      expect(extractCurrency("€500")).toBe("EUR");
      expect(extractCurrency("£500")).toBe("GBP");
      expect(extractCurrency("50000")).toBe("INR"); // default
    });
  });

  describe("extractCondition", () => {
    it("detects condition preferences", () => {
      expect(extractCondition("refurbished laptop")).toBe("refurbished");
      expect(extractCondition("refurb macbook")).toBe("refurbished");
      expect(extractCondition("new laptop")).toBe("new");
      expect(extractCondition("either condition")).toBe("either");
      expect(extractCondition("don't care about condition")).toBe("either");
      expect(extractCondition("laptop")).toBeNull();
    });
  });

  describe("extractIntendedUse", () => {
    it("detects common use cases", () => {
      expect(extractIntendedUse("laptop for coding")).toBe("coding");
      expect(extractIntendedUse("gaming laptop")).toBe("gaming");
      expect(extractIntendedUse("video editing workstation")).toBe("video editing");
      expect(extractIntendedUse("travel laptop")).toBe("travel");
      expect(extractIntendedUse("office work")).toBe("office");
      expect(extractIntendedUse("student laptop")).toBe("student");
      expect(extractIntendedUse("music production")).toBe("music");
      expect(extractIntendedUse("random text")).toBeNull();
    });
  });

  describe("classifyCategory", () => {
    it("classifies product categories from keywords", () => {
      expect(classifyCategory("best laptop for coding")).toBe("laptop");
      expect(classifyCategory("macbook pro")).toBe("laptop");
      expect(classifyCategory("iphone 15")).toBe("smartphone");
      expect(classifyCategory("android phone")).toBe("smartphone");
      expect(classifyCategory("sony headphones")).toBe("headphones");
      expect(classifyCategory("airpods pro")).toBe("headphones");
      expect(classifyCategory("tablet")).toBe("gadgets");
      expect(classifyCategory("smartwatch")).toBe("gadgets");
      expect(classifyCategory("random thing")).toBe("gadgets");
    });
  });

  describe("extractModelTokens", () => {
    it("extracts alphanumeric model identifiers", () => {
      expect(extractModelTokens("Sony WH-1000XM5 wireless")).toEqual(["wh1000xm5"]);
      expect(extractModelTokens("iPhone 15 Pro")).toEqual(["iphone15pro"]);
      expect(extractModelTokens("MacBook Pro M3")).toEqual(["macbookprom3"]);
      expect(extractModelTokens("quiet comfortable laptop")).toEqual([]);
    });

    it("ignores generic numbers and years", () => {
      expect(extractModelTokens("under 25,000 headphone")).toEqual([]);
      expect(extractModelTokens("I want the 2026 model")).toEqual([]);
    });
  });

  describe("extractPriorities", () => {
    it("extracts priority keywords before 'over' boundary", () => {
      const result = extractPriorities("prioritize battery life and Linux over GPU performance");
      expect(result).toContain("battery");
      expect(result).toContain("life");
      expect(result).toContain("linux");
      expect(result).not.toContain("gpu");
    });

    it("handles prefer/priority phrasing", () => {
      expect(extractPriorities("I prefer quiet operation")).toContain("quiet");
      expect(extractPriorities("priority to portability")).toContain("portability");
      expect(extractPriorities("no priorities in this message")).toEqual([]);
    });
  });

  describe("extractExclusions", () => {
    it("extracts explicit exclusions", () => {
      expect(extractExclusions("without ANC")).toEqual(["anc"]);
      expect(extractExclusions("not gaming laptop")).toEqual(["gaming"]);
      expect(extractExclusions("no touchscreen")).toEqual(["touchscreen"]);
      expect(extractExclusions("laptop without windows")).toEqual(["windows"]);
    });
  });

  describe("buildSpecification", () => {
    it("builds a complete specification from a detailed message", () => {
      const msg = "best laptop for coding under ₹80,000 with 16 GB RAM and 512 GB SSD, prefer lightweight, without touchscreen";
      const spec = buildSpecification(msg);

      expect(spec.category).toBe("laptop");
      expect(spec.budgetInr).toBe(80000);
      expect(spec.currency).toBe("INR");
      expect(spec.intendedUse).toBe("coding");
      expect(spec.mustHave.some((c) => c.attribute === "ram" && c.value === 16)).toBe(true);
      expect(spec.mustHave.some((c) => c.attribute === "storage" && c.value === 512)).toBe(true);
      expect(spec.preferences.some((c) => c.attribute === "weight")).toBe(true);
      expect(spec.exclusions.some((c) => c.attribute === "touchscreen" && c.stringValue === "false")).toBe(true);
      expect(spec.priorities).toContain("lightweight");
    });

    it("handles vague requests with uncertain requirements", () => {
      const msg = "good laptop for work";
      const spec = buildSpecification(msg);

      expect(spec.category).toBe("laptop");
      expect(spec.budgetInr).toBeNull();
      expect(spec.uncertain.length).toBeGreaterThan(0);
      expect(spec.uncertain.some((u) => u.reason === "missing_value")).toBe(true);
    });

    it("handles conflicting constraints", () => {
      const msg = "laptop with 16 GB RAM but also 8 GB RAM";
      const spec = buildSpecification(msg);
      // Both constraints extracted, uncertainty may flag conflict
      const ramConstraints = spec.mustHave.filter((c) => c.attribute === "ram");
      expect(ramConstraints.length).toBeGreaterThanOrEqual(1);
    });

    it("handles missing budget gracefully", () => {
      const msg = "laptop for coding";
      const spec = buildSpecification(msg);

      expect(spec.budgetInr).toBeNull();
      expect(spec.currency).toBe("INR");
    });

    it("handles unsupported categories", () => {
      const msg = "best toaster for bagels";
      const spec = buildSpecification(msg);

      expect(spec.category).toBe("gadgets");
      // Should still extract any constraints mentioned
    });

    it("extracts implied constraints from intended use", () => {
      const msg = "laptop for gaming under ₹1,00,000";
      const spec = buildSpecification(msg);

      expect(spec.intendedUse).toBe("gaming");
      expect(spec.mustHave.some((c) => c.attribute === "gpu" && c.stringValue === "true")).toBe(true);
      expect(spec.mustHave.some((c) => c.attribute === "refreshRate" && c.value === 120)).toBe(true);
    });

    it("extracts implied constraints for video editing", () => {
      const msg = "laptop for video editing";
      const spec = buildSpecification(msg);

      expect(spec.intendedUse).toBe("video editing");
      expect(spec.mustHave.some((c) => c.attribute === "ram" && c.value === 32)).toBe(true);
      expect(spec.mustHave.some((c) => c.attribute === "gpu" && c.stringValue === "true")).toBe(true);
      expect(spec.mustHave.some((c) => c.attribute === "storage" && c.value === 1000)).toBe(true);
    });

    it("extracts implied constraints for travel", () => {
      const msg = "lightweight laptop for travel";
      const spec = buildSpecification(msg);

      expect(spec.intendedUse).toBe("travel");
      expect(spec.mustHave.some((c) => c.attribute === "weight" && c.value === 1.5)).toBe(true);
      expect(spec.mustHave.some((c) => c.attribute === "batteryLife" && c.value === 8)).toBe(true);
    });
  });

  describe("fallbackSpecification", () => {
    it("produces valid specification without LLM", () => {
      const spec = fallbackSpecification("laptop under ₹50,000");
      expect(spec.category).toBe("laptop");
      expect(spec.budgetInr).toBe(50000);
      expect(spec.rawMessage).toBe("laptop under ₹50,000");
    });

    it("uses history context", () => {
      const spec = fallbackSpecification("cheaper one", [{ role: "user", content: "laptop under ₹80,000" }]);
      expect(spec.budgetInr).toBe(80000); // from history
    });
  });
});

describe("specification parser", () => {
  it("parses valid specification JSON", () => {
    const json = JSON.stringify({
      category: "laptop",
      budgetInr: 80000,
      currency: "INR",
      mustHave: [{ attribute: "ram", original: "16 GB RAM", operator: "gte", value: 16, confidence: 0.95 }],
      preferences: [],
      exclusions: [],
      uncertain: [],
      priorities: ["battery"],
      modelTokens: [],
      intendedUse: "coding",
      condition: "new",
      rawMessage: "laptop for coding under ₹80,000 with 16 GB RAM",
    });
    const spec = parseSpecification(json);
    expect(spec.category).toBe("laptop");
    expect(spec.budgetInr).toBe(80000);
    expect(spec.mustHave[0].attribute).toBe("ram");
    expect(spec.mustHave[0].value).toBe(16);
  });

  it("handles missing optional fields", () => {
    const json = JSON.stringify({ category: "laptop", rawMessage: "test" });
    const spec = parseSpecification(json);
    expect(spec.category).toBe("laptop");
    expect(spec.budgetInr).toBeNull();
    expect(spec.mustHave).toEqual([]);
    expect(spec.preferences).toEqual([]);
    expect(spec.exclusions).toEqual([]);
    expect(spec.uncertain).toEqual([]);
    expect(spec.priorities).toEqual([]);
    expect(spec.modelTokens).toEqual([]);
    expect(spec.intendedUse).toBeNull();
    expect(spec.condition).toBeNull();
  });

  it("filters invalid constraints", () => {
    const json = JSON.stringify({
      category: "laptop",
      rawMessage: "test",
      mustHave: [
        { attribute: "ram", original: "16 GB", operator: "gte", value: 16, confidence: 0.9 },
        { attribute: "", original: "invalid", operator: "gte", confidence: 0.5 }, // missing attribute
        { original: "no attr" }, // missing attribute
      ],
    });
    const spec = parseSpecification(json);
    expect(spec.mustHave.length).toBe(1);
    expect(spec.mustHave[0].attribute).toBe("ram");
  });

  it("filters invalid uncertain entries", () => {
    const json = JSON.stringify({
      category: "laptop",
      rawMessage: "test",
      uncertain: [
        { original: "good battery", reason: "missing_value", suggestions: ["8+ hours"] },
        { reason: "missing_value" }, // missing original
      ],
    });
    const spec = parseSpecification(json);
    expect(spec.uncertain.length).toBe(1);
    expect(spec.uncertain[0].original).toBe("good battery");
  });

  it("clamps confidence to 0-1", () => {
    const json = JSON.stringify({
      category: "laptop",
      rawMessage: "test",
      mustHave: [
        { attribute: "ram", original: "16 GB", operator: "gte", value: 16, confidence: 1.5 },
        { attribute: "storage", original: "512 GB", operator: "gte", value: 512, confidence: -0.5 },
      ],
    });
    const spec = parseSpecification(json);
    expect(spec.mustHave[0].confidence).toBe(1);
    expect(spec.mustHave[1].confidence).toBe(0);
  });
});

describe("ATTRIBUTE_MAP coverage", () => {
  it("has patterns for laptop attributes", () => {
    expect(ATTRIBUTE_MAP.laptop).toBeDefined();
    expect(ATTRIBUTE_MAP.laptop.ram).toBeDefined();
    expect(ATTRIBUTE_MAP.laptop.storage).toBeDefined();
    expect(ATTRIBUTE_MAP.laptop.gpu).toBeDefined();
    expect(ATTRIBUTE_MAP.laptop.weight).toBeDefined();
    expect(ATTRIBUTE_MAP.laptop.batteryLife).toBeDefined();
  });

  it("has patterns for smartphone attributes", () => {
    expect(ATTRIBUTE_MAP.smartphone).toBeDefined();
    expect(ATTRIBUTE_MAP.smartphone.storage).toBeDefined();
    expect(ATTRIBUTE_MAP.smartphone.camera).toBeDefined();
    expect(ATTRIBUTE_MAP.smartphone["5g"]).toBeDefined();
  });

  it("has patterns for headphones attributes", () => {
    expect(ATTRIBUTE_MAP.headphones).toBeDefined();
    expect(ATTRIBUTE_MAP.headphones.anc).toBeDefined();
    expect(ATTRIBUTE_MAP.headphones.wireless).toBeDefined();
    expect(ATTRIBUTE_MAP.headphones.codec).toBeDefined();
  });
});