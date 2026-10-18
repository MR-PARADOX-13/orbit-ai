/* Product-data adapter. No live source is configured in this build; when one
   is added via env (SERPAPI_API_KEY + PRODUCT_DATA_SOURCE=serpapi) the adapter
   is used as-is. Everything returned by search() is src_is_live=true data; when
   no source is configured the pipeline stays in heuristic_checklist mode and
   NEVER invents numbers. */

export interface ProductQuery {
  q: string;
  budget?: string;
}

export interface ProductListing {
  title: string;
  price: string;
  vendor: string;
  /** true only when populated from the live source */
  isLive: boolean;
}

export interface ProductSource {
  kind: "none" | "serpapi";
  reason?: string;
  search(query: ProductQuery, signal?: AbortSignal): Promise<ProductListing[]>;
}

function none(kind = "not-configured"): ProductSource {
  return {
    kind: "none",
    reason: kind,
    async search() {
      return [];
    },
  };
}

const SERP_ENDPOINT = "https://serpapi.com/search.json";

function serpapi(key: string): ProductSource {
  return {
    kind: "serpapi",
    async search(query, signal) {
      const params = new URLSearchParams({
        engine: "google_shopping",
        q: query.q,
        hl: "en",
        num: "10",
        api_key: key,
      });
      const res = await fetch(`${SERP_ENDPOINT}?${params}`, { signal });
      if (!res.ok) {
        throw new Error(`serpapi: HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        shopping_results?: { title?: string; extracted_price?: number; source?: string }[];
      };
      const rows = data.shopping_results ?? [];
      return rows
        .filter((r) => typeof r.title === "string" && typeof r.extracted_price === "number")
        .slice(0, 5)
        .map((r) => ({
          title: String(r.title).slice(0, 160),
          price: `₹${(r.extracted_price as number).toLocaleString("en-IN")}`,
          vendor: typeof r.source === "string" ? String(r.source).slice(0, 60) : "",
          isLive: true,
        }));
    },
  };
}

/** Resolved from env per call (no import-time caching — tests/latest key wins). */
export function getProductSource(env: Record<string, string | undefined> = process.env): ProductSource {
  const kind = (env.PRODUCT_DATA_SOURCE ?? "").toLowerCase();
  const key = env.SERPAPI_API_KEY ?? env.SERP_API_KEY;
  if (kind === "serpapi" && key) return serpapi(key);
  if (kind && kind !== "none") return none(`unsupported: PRODUCT_DATA_SOURCE=${kind}`);
  return none();
}
