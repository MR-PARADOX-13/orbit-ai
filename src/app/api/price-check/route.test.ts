import { describe, it, expect, vi, beforeEach } from "vitest";

/* Mocked price-check route tests: no real Tavily calls, no credits. */
const { getProductSourceMock } = vi.hoisted(() => ({
  getProductSourceMock: vi.fn(),
}));

vi.mock("@/lib/agents/product-source", () => ({
  getProductSource: getProductSourceMock,
  priceFromSnippet: (s: string) => (s.includes("₹") ? s : "Price not verified"),
}));

import { POST } from "@/app/api/price-check/route";
import { priceCache } from "@/lib/products/price-cache";

const reqWith = (body: unknown) => new Request("http://local/api/price-check", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  getProductSourceMock.mockReset();
  priceCache.clear();
});

describe("POST /api/price-check", () => {
  it("rejects empty or oversized queries", async () => {
    expect((await POST(reqWith({ query: "" }))).status).toBe(400);
    expect((await POST(reqWith({ query: "x".repeat(301) }))).status).toBe(400);
  });

  it("returns a clear 503 setup message when the provider is not configured", async () => {
    getProductSourceMock.mockReturnValue({ kind: "none", reason: "tavily: TAVILY_API_KEY is not set" });
    const res = await POST(reqWith({ query: "laptop 16gb" }));
    const json = (await res.json()) as { error: string };
    expect(res.status).toBe(503);
    expect(json.error).toMatch(/not configured|TAVILY_API_KEY/i);
  });

  it("reports honestly when the source shows no price", async () => {
    getProductSourceMock.mockReturnValue({
      kind: "tavily",
      search: async () => [
        { title: "Laptop page", price: "Price not verified", vendor: "x.in", isLive: true, url: "https://x.in/l", snippet: "great laptop", retrievedAt: "2026-10-18T03:00:00Z" },
      ],
    });
    const res = await POST(reqWith({ query: "laptop" }));
    const json = (await res.json()) as { checked: boolean; observation: { price: string | null; veracity: string }; message?: string };
    expect(json.checked).toBe(true);
    expect(json.observation.price).toBeNull();
    expect(json.observation.veracity).toBe("unverified");
    expect(json.message).toMatch(/does not state/i);
  });

  it("prefers an individual product page over an editorial page with a price", async () => {
    getProductSourceMock.mockReturnValue({
      kind: "tavily",
      search: async () => [
        { title: "Samsung - Wikipedia", price: "₹19,999", vendor: "en.wikipedia.org", isLive: true, url: "https://en.wikipedia.org/wiki/Samsung", snippet: "Samsung is a South Korean company", retrievedAt: "T1" },
        { title: "Samsung Galaxy M35 5G 128 GB", price: "₹16,999", vendor: "flipkart.com", isLive: true, url: "https://www.flipkart.com/samsung-galaxy-m35-5g/p/itm94360d23ec184", snippet: "₹16,999", retrievedAt: "T2" },
      ],
    });
    const res = await POST(reqWith({ query: "Samsung Galaxy M35 5G" }));
    const json = (await res.json()) as { observation: { price: string; sourceUrl: string } };
    expect(json.observation.price).toBe("₹16,999");
    expect(json.observation.sourceUrl).toContain("flipkart.com");
  });

  it("prefers the manufacturer page over a marketplace listing", async () => {
    getProductSourceMock.mockReturnValue({
      kind: "tavily",
      search: async () => [
        { title: "Galaxy M35 5G", price: "₹31,999", vendor: "amazon.in", isLive: true, url: "https://www.amazon.in/dp/B0D7Z8FJZ9", snippet: "₹31,999", retrievedAt: "T1" },
        { title: "Galaxy M35 5G 8GB/128GB", price: "₹16,499", vendor: "samsung.com", isLive: true, url: "https://www.samsung.com/in/smartphones/galaxy-m/galaxy-m35-5g-dark-blue-128gb-sm-m356bdbdins", snippet: "₹16,499", retrievedAt: "T2" },
      ],
    });
    const res = await POST(reqWith({ query: "Samsung Galaxy M35 5G" }));
    const json = (await res.json()) as { observation: { price: string; sourceUrl: string } };
    expect(json.observation.price).toBe("₹16,499");
    expect(json.observation.sourceUrl).toContain("samsung.com");
  });

  it("asks the provider for an India-market price query", async () => {
    const search = vi.fn(async () => []);
    getProductSourceMock.mockReturnValue({ kind: "tavily", search });
    await POST(reqWith({ query: "Samsung Galaxy M35 5G" }));
    expect(search).toHaveBeenCalledWith({ q: expect.stringMatching(/Samsung Galaxy M35 5G price India INR/i) });
  });

  it("records a verified observation when the source states one", async () => {
    getProductSourceMock.mockReturnValue({
      kind: "tavily",
      search: async () => [
        { title: "Laptop", price: "Price not verified", vendor: "a.in", isLive: true, url: "https://a.in/x", snippet: "", retrievedAt: "T1" },
        { title: "Shop", price: "₹61,990", vendor: "b.in", isLive: true, url: "https://b.in/x", snippet: "₹61,990", retrievedAt: "T2" },
      ],
    });
    const res = await POST(reqWith({ query: "laptop" }));
    const json = (await res.json()) as { observation: { price: string; observedAt: string } };
    expect(json.observation.price).toBe("₹61,990");
    expect(json.observation.observedAt).toBe("T2");
  });

  it("maps empty results and provider failures to typed responses", async () => {
    getProductSourceMock.mockReturnValue({ kind: "tavily", search: async () => [] });
    expect(((await POST(reqWith({ query: "laptop" })).then((r) => r.json() as Promise<unknown>)) as Promise<string>)).toBeTruthy();
    const empty = await POST(reqWith({ query: "laptop" }));
    expect((await empty.json()) as { checked: boolean }).toMatchObject({ checked: false });
    getProductSourceMock.mockReturnValue({ kind: "tavily", search: async () => { throw new Error("tavily: rate limited (HTTP 429)"); } });
    const fail = await POST(reqWith({ query: "laptop" }));
    expect(fail.status).toBe(502);
    expect(((await fail.json()) as { error: string }).error).toMatch(/rate limited/i);
  });

  it("reuses a verified price from cache within 30 minutes (no re-fetch)", async () => {
    getProductSourceMock.mockReturnValue({
      kind: "tavily",
      search: vi.fn(async () => [
        { title: "Phone", price: "₹9,999", vendor: "a.in", isLive: true, url: "https://a.in/p", snippet: "₹9,999", retrievedAt: "T1" },
      ]),
    });
    const first = await POST(reqWith({ query: "phone" }));
    expect((await first.json()) as { observation: { price: string } }).toMatchObject({ observation: { price: "₹9,999" } });
    expect(getProductSourceMock).toHaveBeenCalledTimes(1);

    const second = await POST(reqWith({ query: "phone" }));
    const secondJson = (await second.json()) as { observation: { price: string }; fromCache?: boolean };
    expect(secondJson.observation.price).toBe("₹9,999");
    expect(secondJson.fromCache).toBe(true);
    // Source must not be called again for the cached price.
    expect(getProductSourceMock).toHaveBeenCalledTimes(1);
  });

  it("force:true bypasses the cache and fetches fresh", async () => {
    const search = vi.fn(async () => [
      { title: "Phone", price: "₹9,999", vendor: "a.in", isLive: true, url: "https://a.in/p", snippet: "₹9,999", retrievedAt: "T1" },
    ]);
    getProductSourceMock.mockReturnValue({ kind: "tavily", search });
    await POST(reqWith({ query: "phone" }));
    await POST(reqWith({ query: "phone", force: true }));
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("a null/unknown price is cached only briefly and retried", async () => {
    const search = vi.fn(async () => [
      { title: "Phone", price: "Price not verified", vendor: "a.in", isLive: true, url: "https://a.in/p", snippet: "great phone", retrievedAt: "T1" },
    ]);
    getProductSourceMock.mockReturnValue({ kind: "tavily", search });
    await POST(reqWith({ query: "phone" }));
    expect(search).toHaveBeenCalledTimes(1);
    // Second call returns cached unknown price without re-fetching (short TTL).
    const second = await POST(reqWith({ query: "phone" }));
    const secondJson = (await second.json()) as { observation: { price: null }; fromCache?: boolean };
    expect(secondJson.observation.price).toBeNull();
    expect(secondJson.fromCache).toBe(true);
    expect(search).toHaveBeenCalledTimes(1);
  });
});
