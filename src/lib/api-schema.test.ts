import { describe, it, expect } from "vitest";
import { standardizeCard, isChatSuccessResponse, type ChatCard } from "@/lib/api-schema";

const fullCard: ChatCard = {
  badge: "Assistant suggestion (demo)",
  title: "Mid-range coding laptop",
  price: "",
  blurb: "Balances CPU and memory.",
  specs: ["16 GB RAM", "i5-class CPU"],
  alternates: [{ title: "Gaming rig", why: "More GPU power." }],
  isLive: false,
  imageUrl: null,
};

describe("standardizeCard", () => {
  it("accepts a valid card untouched", () => {
    expect(standardizeCard(fullCard)).toEqual(fullCard);
  });

  it("returns null for non-object or title-less data", () => {
    expect(standardizeCard(null)).toBeNull();
    expect(standardizeCard("x")).toBeNull();
    expect(standardizeCard({ blurb: "no title" })).toBeNull();
  });

  it("falls back defaults instead of throwing on missing fields", () => {
    const card = standardizeCard({ title: "Some product" });
    expect(card).toEqual({
      badge: "Assistant suggestion",
      title: "Some product",
      price: "",
      blurb: "",
      specs: [],
      alternates: [],
      isLive: false,
      imageUrl: null,
    });
  });

  it("drops non-string spec chips and over-length alternates", () => {
    const card = standardizeCard({
      title: "t",
      specs: [42, "ok", "a".repeat(400)],
      alternates: [null, { title: "a" }, { title: "b", why: "why b" }],
    });
    expect(card?.specs).toEqual(["ok", "a".repeat(300)]);
    expect(card?.alternates).toEqual([
      { title: "a", why: "" },
      { title: "b", why: "why b" },
    ]);
  });

  it("truncates oversized strings", () => {
    const card = standardizeCard({
      title: "t".repeat(400),
      price: "p".repeat(100),
      blurb: "b".repeat(1000),
    });
    expect(card?.title.length).toBe(160);
    expect(card?.price.length).toBe(60);
    expect(card?.blurb.length).toBe(600);
  });
});

describe("isChatSuccessResponse", () => {
  it("validates a full success body", () => {
    expect(
      isChatSuccessResponse({
        reply: { text: "answer", card: fullCard },
        usage: [{ agent: "orchestrator", model: "m", tokens: 10 }],
      }),
    ).toBe(true);
  });

  it("rejects malformed bodies", () => {
    expect(isChatSuccessResponse({ error: "x" })).toBe(false);
    expect(isChatSuccessResponse({ reply: { card: null }, usage: [] })).toBe(false);
    expect(isChatSuccessResponse({ reply: { text: "x", card: fullCard }, usage: 'no' })).toBe(false);
    expect(isChatSuccessResponse({ reply: { text: "x", card: { blurb: "no title" } }, usage: [] })).toBe(false);
  });
});
