import { describe, it, expect } from "vitest";
import { vi } from "vitest";
import { getProductSource } from "@/lib/agents/product-source";

describe("product source gating", () => {
  it("is unavailable without config — never invents data", () => {
    const src = getProductSource({});
    expect(src.kind).toBe("none");
    expect(src.reason).toBe("not-configured");
    return src.search({ q: "laptop" }).then((rows) => expect(rows).toEqual([]));
  });

  it("rejects unsupported source kinds with a reason instead of crashing", () => {
    const src = getProductSource({ PRODUCT_DATA_SOURCE: "made_up" });
    expect(src.kind).toBe("none");
    expect(src.reason).toContain("unsupported");
  });

  it("requires both source kind and key — key alone does not enable lookup", () => {
    expect(getProductSource({ SERPAPI_API_KEY: "k" }).kind).toBe("none");
    expect(getProductSource({ SERPAPI_API_KEY: "k", PRODUCT_DATA_SOURCE: "none" }).kind).toBe("none");
  });

  it("with kind+key configured, parses live listings", async () => {
    const fakeFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          shopping_results: [
            { title: "Lenovo IdeaPad Slim 5", extracted_price: 61990, source: "Flipkart" },
            { title: "no-price row", source: "Amazon" },
            { title: "acer swift go", extracted_price: 68000, source: "Croma" },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fakeFetch);
    const src = getProductSource({ PRODUCT_DATA_SOURCE: "serpapi", SERPAPI_API_KEY: "test-only" });
    expect(src.kind).toBe("serpapi");
    const rows = await src.search({ q: "laptop 16gb" });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ title: "Lenovo IdeaPad Slim 5", price: "₹61,990", vendor: "Flipkart", isLive: true });
    vi.unstubAllGlobals();
  });
});

