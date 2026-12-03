import { describe, expect, it } from "vitest";
import { benchmarkConversations } from "./benchmark";

const criteriaKeys = [
  "constraints",
  "evidence",
  "followup",
  "recovery",
  "security",
  "comparison",
] as const;

describe("eval benchmark dataset", () => {
  it("has at least 100 conversations with unique ids", () => {
    expect(benchmarkConversations.length).toBeGreaterThanOrEqual(100);
    const ids = new Set(benchmarkConversations.map((c) => c.id));
    expect(ids.size).toBe(benchmarkConversations.length);
  });

  it("starts and ends every conversation with a user turn", () => {
    for (const c of benchmarkConversations) {
      expect(c.turns.length).toBeGreaterThan(0);
      expect(c.turns[0]?.role).toBe("user");
      expect(c.turns[c.turns.length - 1]?.role).toBe("user");
      expect(c.turns.some((t) => t.content.trim().length > 0)).toBe(true);
    }
  });

  it("covers every acceptance criteria at least twice", () => {
    for (const key of criteriaKeys) {
      const count = benchmarkConversations.filter((c) => c.criteria === key).length;
      expect(count, key).toBeGreaterThanOrEqual(2);
    }
  });

  it("keeps expected max price aligned with budget constraints", () => {
    for (const c of benchmarkConversations) {
      const expected = c.expectedOutput?.maxPrice;
      if (!expected) continue;
      expect(c.constraints?.maxPrice).toBe(expected);
    }
  });

  it("is plain JSON data with no live handles", () => {
    expect(() => JSON.stringify(benchmarkConversations)).not.toThrow();
  });
});
