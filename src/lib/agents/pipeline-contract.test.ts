import { describe, it, expect } from "vitest";
import { cardFromRanking, userFacingError, gate } from "@/lib/agents/pipeline";
import { isChatSuccessResponse } from "@/lib/api-schema";
import type { Ranking } from "@/lib/agents/schemas";
import { LLMError } from "@/lib/agents/llm-client";
import { getProviderStatus } from "@/lib/agents/provider-config";

const ranking: Ranking = {
  mode: "heuristic_checklist",
  items: [
    { rank: 1, title: "Mid-range coding laptop", why: "16 GB RAM helps.", caution: "No verified price." },
    { rank: 2, title: "Gaming rig", why: "More GPU.", caution: "Fan noise." },
    { rank: 3, title: "Ultrabook", why: "Portable.", caution: " soldered RAM." },
  ],
};

const discovery = { requirements: ["at least 16 GB RAM", "i5-class CPU"], preferences: ["lightweight"], budget: "₹80,000", category: "laptop" };

describe("cardFromRanking — specs vs product categories separation", () => {
  it("spec chips come from requirements, never from other ranked items", () => {
    const card = cardFromRanking(ranking, discovery);
    expect(card).not.toBeNull();
    expect(card?.specs).toEqual(["at least 16 GB RAM", "i5-class CPU"]);
    for (const spec of card?.specs ?? []) {
      expect(spec).not.toMatch(/laptop|rig|ultrabook/i);
    }
  });

  it("other ranked products land in alternates", () => {
    const card = cardFromRanking(ranking, discovery);
    expect(card?.alternates.map((a) => a.title)).toEqual(["Gaming rig", "Ultrabook"]);
    expect(card?.title).toBe("Mid-range coding laptop");
  });

  it("cards carry the demo badge and empty price with no live source", () => {
    const card = cardFromRanking(ranking, discovery);
    expect(card?.badge).toContain("demo");
    expect(card?.price).toBe("");
    expect(card?.isLive).toBe(false);
  });

  it("survives odd ranking payloads via standardizeCard", () => {
    expect(cardFromRanking({ mode: "live_data", items: [] }, discovery)).toBeNull();
  });

  it("live ranking mode flips isLive only with a real source", () => {
    const live: Ranking = { mode: "live_data", items: ranking.items };
    const card = cardFromRanking(live, discovery);
    expect(card?.isLive).toBe(true);
  });
});

describe("response contract", () => {
  it("a full success body validates against the shared schema", () => {
    const card = cardFromRanking(ranking, discovery);
    expect(
      isChatSuccessResponse({
        reply: { text: "r", card },
        usage: [{ agent: "orchestrator", model: "m", tokens: 3 }],
      }),
    ).toBe(true);
  });
});

describe("provider failure categories", () => {
  it("timeout → 504 wording; network → 502 wording; unknown kinds stay generic", () => {
    expect(userFacingError(new LLMError("timeout", "Provider timed out after 30000ms."))).toMatch(/took too long/i);
    expect(userFacingError(new LLMError("network", "fetch failed"))).toMatch(/reach the AI provider/i);
    expect(userFacingError(new LLMError("bad-response", "weird"))).toMatch(/unexpected response/i);
  });

  it("config errors pass configuration guidance through", () => {
    const msg = getProviderStatus().diagnostics.message;
    const diag = new LLMError("config", "No API credentials configured. Set OPENAI_API_KEY …");
    expect(userFacingError(diag)).toBe(diag.message);
    expect(msg.length).toBeGreaterThan(0);
  });
});

describe("concurrency gate", () => {
  it("never runs more than `limit` tasks at once", async () => {
    let active = 0;
    let peak = 0;
    const makeTask = () => async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
    };
    const results = await gate(
      Array.from({ length: 9 }, makeTask),
      3,
    );
    expect(results).toHaveLength(9);
    expect(peak).toBeLessThanOrEqual(3);
  });
});
