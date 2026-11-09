import { describe, it, expect } from "vitest";
import {
  createContext,
  mergeContext,
  contextFromDiscovery,
  getMissingEssential,
  getClarifyingQuestion,
  markQuestionAsked,
  resolveReference,
  addReference,
  isContextComplete,
  contextToPrefs,
  type ConversationContext,
} from "@/lib/conversation/context";
import type { ShoppingPrefs } from "@/lib/prefs";

describe("conversation context — createContext", () => {
  it("creates empty context with defaults", () => {
    const ctx = createContext();
    expect(ctx.category).toBeNull();
    expect(ctx.budget).toBeNull();
    expect(ctx.currency).toBe("INR");
    expect(ctx.priorities).toEqual([]);
    expect(ctx.mustHaves).toEqual([]);
    expect(ctx.excluded).toEqual([]);
    expect(ctx.shortlist).toEqual([]);
    expect(ctx.productReferences).toEqual([]);
    expect(ctx.comparison).toEqual([]);
    expect(ctx.prefs).toBeNull();
    expect(ctx.askedQuestions).toEqual([]);
    expect(ctx.updatedAt).toBeTruthy();
  });
});

describe("conversation context — mergeContext", () => {
  const base: ConversationContext = createContext();

  it("updates only provided dimensions", () => {
    const updated = mergeContext(base, { category: "smartphone" });
    expect(updated.category).toBe("smartphone");
    expect(updated.budget).toBeNull();
    expect(updated.currency).toBe("INR");
    expect(updated.updatedAt).not.toBe(base.updatedAt);
  });

  it("does not discard existing values", () => {
    const step1 = mergeContext(base, { category: "smartphone", budget: "under ₹20000" });
    const step2 = mergeContext(step1, { priorities: ["camera"] });
    expect(step2.category).toBe("smartphone");
    expect(step2.budget).toBe("under ₹20000");
    expect(step2.priorities).toEqual(["camera"]);
  });

  it("merges budgets correctly", () => {
    const updated = mergeContext(base, { budget: "under ₹30000" });
    expect(updated.budget).toBe("under ₹30000");
  });

  it("merges must-haves", () => {
    const updated = mergeContext(base, { mustHaves: ["5G", "OLED"] });
    expect(updated.mustHaves).toEqual(["5G", "OLED"]);
  });

  it("merges excluded items", () => {
    const updated = mergeContext(base, { excluded: ["Apple"] });
    expect(updated.excluded).toEqual(["Apple"]);
  });

  it("sets shortlist", () => {
    const updated = mergeContext(base, { shortlist: ["p1", "p2"] });
    expect(updated.shortlist).toEqual(["p1", "p2"]);
  });

  it("sets comparison", () => {
    const updated = mergeContext(base, { comparison: ["p1", "p2"] });
    expect(updated.comparison).toEqual(["p1", "p2"]);
  });

  it("sets prefs", () => {
    const prefs: ShoppingPrefs = {
      country: "India",
      currency: "INR",
      budget: "under ₹50000",
      brands: [],
      categories: [],
      intendedUse: null,
      mustHaves: [],
      dealBreakers: [],
      condition: "either",
    };
    const updated = mergeContext(base, { prefs });
    expect(updated.prefs).toEqual(prefs);
  });
});

describe("conversation context — contextFromDiscovery", () => {
  it("extracts category and budget from discovery", () => {
    const ctx = contextFromDiscovery(createContext(), {
      category: "smartphone",
      budget: "under ₹15000",
      requirements: ["good camera"],
      preferences: ["battery"],
    });
    expect(ctx.category).toBe("smartphone");
    expect(ctx.budget).toBe("under ₹15000");
    expect(ctx.mustHaves).toEqual(["good camera"]);
    expect(ctx.priorities).toEqual(["battery"]);
  });

  it("keeps existing budget when discovery has none", () => {
    const ctx = contextFromDiscovery(
      createContext(),
      { category: "laptop", requirements: [], preferences: [] },
    );
    expect(ctx.category).toBe("laptop");
    expect(ctx.budget).toBeNull();
  });

  it("merges prefs", () => {
    const prefs: ShoppingPrefs = {
      country: "India",
      currency: "INR",
      budget: null,
      brands: [],
      categories: [],
      intendedUse: null,
      mustHaves: [],
      dealBreakers: [],
      condition: "either",
    };
    const ctx = contextFromDiscovery(
      createContext(),
      { category: "smartphone", budget: "under ₹20000", requirements: [], preferences: [] },
      prefs,
    );
    expect(ctx.prefs).toEqual(prefs);
  });
});

describe("conversation context — getMissingEssential", () => {
  it("returns category and budget when both missing", () => {
    const missing = getMissingEssential(createContext());
    expect(missing).toEqual(["category", "budget"]);
  });

  it("returns only budget when category set", () => {
    const ctx = mergeContext(createContext(), { category: "smartphone" });
    expect(getMissingEssential(ctx)).toEqual(["budget"]);
  });

  it("returns empty when both present", () => {
    const ctx = mergeContext(createContext(), {
      category: "smartphone",
      budget: "under ₹20000",
    });
    expect(getMissingEssential(ctx)).toEqual([]);
  });
});

describe("conversation context — getClarifyingQuestion", () => {
  it("returns question for missing category", () => {
    const q = getClarifyingQuestion(createContext(), "category");
    expect(q).toContain("product");
  });

  it("returns question for missing budget", () => {
    const q = getClarifyingQuestion(createContext(), "budget");
    expect(q).toContain("budget");
  });

  it("returns null when question already asked", () => {
    const ctx = mergeContext(createContext(), { askedQuestions: ["category"] });
    expect(getClarifyingQuestion(ctx, "category")).toBeNull();
  });

  it("returns null for unknown dimension", () => {
    expect(getClarifyingQuestion(createContext(), "color")).toBeNull();
  });
});

describe("conversation context — markQuestionAsked", () => {
  it("adds question to asked list", () => {
    const ctx = markQuestionAsked(createContext(), "category");
    expect(ctx.askedQuestions).toContain("category");
    expect(ctx.askedQuestions).not.toContain("budget");
  });

  it("does not duplicate questions", () => {
    const ctx = markQuestionAsked(
      mergeContext(createContext(), { askedQuestions: ["category"] }),
      "category",
    );
    expect(ctx.askedQuestions.filter((q) => q === "category")).toHaveLength(1);
  });
});

describe("conversation context — resolveReference", () => {
  const ctx = mergeContext(createContext(), {
    shortlist: ["p1", "p2", "p3"],
    productReferences: [
      { reference: "the first one", productId: "p1" },
      { reference: "the Samsung", productId: "p2" },
    ],
  });

  it("resolves ordinal references", () => {
    expect(resolveReference(ctx, "first")).toBe("p1");
    expect(resolveReference(ctx, "second")).toBe("p2");
    expect(resolveReference(ctx, "third")).toBe("p3");
  });

  it("resolves exact reference match", () => {
    expect(resolveReference(ctx, "the first one")).toBe("p1");
    expect(resolveReference(ctx, "the Samsung")).toBe("p2");
  });

  it("returns undefined for unknown reference", () => {
    expect(resolveReference(ctx, "the fourth one")).toBeUndefined();
    expect(resolveReference(ctx, "the iPhone")).toBeUndefined();
  });
});

describe("conversation context — addReference", () => {
  it("adds new reference", () => {
    const ctx = addReference(createContext(), "the blue one", "p_blue");
    expect(ctx.productReferences).toEqual([
      { reference: "the blue one", productId: "p_blue" },
    ]);
  });

  it("updates existing reference", () => {
    const ctx = addReference(
      mergeContext(createContext(), {
        productReferences: [{ reference: "the blue one", productId: "p_old" }],
      }),
      "the blue one",
      "p_new",
    );
    expect(ctx.productReferences).toEqual([
      { reference: "the blue one", productId: "p_new" },
    ]);
  });
});

describe("conversation context — isContextComplete", () => {
  it("returns false when essential dims missing", () => {
    expect(isContextComplete(createContext())).toBe(false);
  });

  it("returns true when all essential dims present", () => {
    const ctx = mergeContext(createContext(), {
      category: "smartphone",
      budget: "under ₹20000",
    });
    expect(isContextComplete(ctx)).toBe(true);
  });
});

describe("conversation context — contextToPrefs", () => {
  it("returns null when no prefs", () => {
    expect(contextToPrefs(createContext())).toBeNull();
  });

  it("merges context budget into prefs", () => {
    const prefs: ShoppingPrefs = {
      country: "India",
      currency: "INR",
      budget: null,
      brands: [],
      categories: [],
      intendedUse: null,
      mustHaves: [],
      dealBreakers: [],
      condition: "either",
    };
    const ctx = mergeContext(createContext(), {
      prefs,
      budget: "under ₹25000",
    });
    const result = contextToPrefs(ctx);
    expect(result?.budget).toBe("under ₹25000");
  });
});
