/* Unified product discovery engine.
   Coordinates multiple discovery providers (curated catalogue, Gemini with
   Google Search grounding, Tavily web search), merges and deduplicates their
   results, and preserves source provenance. Provider selection is intelligent:
   curated catalogue first when it adequately covers the request, external
   providers to broaden or supplement.
   No provider failure crashes the workflow — each degrades gracefully.
*/

import { SMARTPHONE_CATALOGUE, catalogueByTier } from "@/lib/products/catalogue";
import { amountToBudgetTier, type CuratedProduct } from "@/lib/products/curated-types";
import { gateProduct, buildGateQuery } from "@/lib/products/intent";
import { normalizeProduct } from "@/lib/products/schema";
import {
  DiscoveryProvider,
  DiscoveryResult,
  ProductQuery,
  SourceReference,
  emptyResult,
} from "@/lib/providers";
import { getProductSource, type ProductListing, type ProductSource } from "@/lib/agents/product-source";
import { gate } from "@/lib/agents/concurrency";
import { getGeminiProvider } from "@/lib/providers/gemini";

const MIN_CURATED_RESULTS = 2;

/** Normalized output of the unified discovery pipeline. */
export interface UnifiedDiscoveryResult {
  products: ProductListing[];
  /** All providers consulted, in order, with their individual results. */
  providerResults: Array<{ provider: string; productCount: number; error?: string }>;
  /** Grounding info merged across all providers. */
  grounding: SourceReference[];
  /** True when at least one external provider was consulted. */
  usedExternalProvider: boolean;
  /** True when curated catalogue alone satisfied the request. */
  satisfiedByCurated: boolean;
}

/** Provider selection decision. */
interface ProviderPlan {
  useCurated: boolean;
  useGemini: boolean;
  useTavily: boolean;
  reason: string;
}

/** Convert a CuratedProduct to a ProductListing with curated provenance. */
function curatedProductToListing(p: CuratedProduct): ProductListing {
  return {
    title: `${p.brand} ${p.model}`,
    price: p.price.price ?? "Price not verified",
    vendor: p.price.source ?? "curated",
    isLive: p.price.sourceType === "live",
    url: p.price.source && /^https?:\/\//i.test(p.price.source) ? p.price.source : undefined,
    snippet: `Curated smartphone: ${p.specs.map((s) => `${s.key}: ${s.value}`).join("; ")}`,
    retrievedAt: p.price.observedAt,
    imageUrl: undefined,
  };
}

/** Decide which providers to consult based on the discovery output.
   Curated catalogue is smartphone-only with known budget tiers.
   External providers supplement when curated coverage is insufficient.
*/
function selectProviders(
  discovery: { category: string; budget?: string; requirements: string[]; preferences: string[] },
  providers: { gemini: DiscoveryProvider; tavily: DiscoveryProvider },
): ProviderPlan {
  const category = discovery.category.toLowerCase();
  const isSmartphone = category === "smartphone";

  // Can curated cover this? Only smartphones, only when budget maps to a tier.
  let curatedCanCover = false;
  if (isSmartphone && discovery.budget) {
    const gateQ = buildGateQuery("", discovery.budget);
    if (gateQ.budget !== null) {
      const tier = amountToBudgetTier(gateQ.budget);
      curatedCanCover = catalogueByTier(tier).length >= MIN_CURATED_RESULTS;
    }
  }

  const useCurated = curatedCanCover;
  const useGemini = providers.gemini.kind === "gemini";
  // Tavily product-source also reports "serpapi" — treat any live source as tavily-compatible.
  const useTavily = providers.tavily.kind !== "none";

  let reason: string;
  if (useCurated && !useGemini && !useTavily) {
    reason = "curated catalogue sufficient";
  } else if (useCurated && (useGemini || useTavily)) {
    reason = "curated catalogue + external providers for breadth";
  } else if (!useCurated && (useGemini || useTavily)) {
    reason = "curated catalogue insufficient or category unsupported — external providers only";
  } else {
    reason = "no providers available — heuristic fallback";
  }

  return { useCurated, useGemini, useTavily, reason };
}

/** Run curated catalogue discovery with hard-gate filtering. */
function runCuratedDiscovery(
  discovery: { category: string; budget?: string; requirements: string[]; preferences: string[] },
  message: string,
): DiscoveryResult {
  const gateQ = buildGateQuery(message, discovery.budget);
  const tier = gateQ.budget !== null ? amountToBudgetTier(gateQ.budget) : null;
  const candidates: CuratedProduct[] = tier
    ? SMARTPHONE_CATALOGUE.filter((p) => p.budgetTier === tier)
    : SMARTPHONE_CATALOGUE;

  // Apply hard gates — never rank a product violating a mandatory constraint.
  const gated = candidates
    .map((p) => {
      const listing = curatedProductToListing(p);
      const product = normalizeProduct(listing, "curated");
      return { p, gate: gateProduct(product, gateQ) };
    })
    .filter((g) => g.gate.reason === null)
    .map((g) => g.p);

  if (!gated.length) {
    return emptyResult("curated", "no curated products match the hard constraints");
  }

  const listings = gated.map(curatedProductToListing);
  return {
    products: listings,
    grounding: {
      provider: "curated",
      searchQueries: [message],
      sources: listings.map((l) => ({ title: l.title, url: l.url ?? "", snippet: l.snippet })),
      retrievedAt: new Date().toISOString(),
    },
  };
}

/** Merge product listings from multiple providers, deduplicating by URL
   and by normalized name. Preserves the first-seen source provenance. */
function mergeAndDedupe(
  results: DiscoveryResult[],
): { products: ProductListing[]; sources: SourceReference[] } {
  const seenUrls = new Set<string>();
  const seenNames = new Set<string>();
  const merged: ProductListing[] = [];
  const allSources: SourceReference[] = [];

  for (const result of results) {
    for (const source of result.grounding.sources) {
      if (!allSources.some((s) => s.url === source.url)) {
        allSources.push(source);
      }
    }

    for (const product of result.products) {
      const urlKey = product.url ?? "";
      const nameKey = product.title.toLowerCase().replace(/\s+/g, " ").trim();

      if (urlKey && seenUrls.has(urlKey)) continue;
      if (seenNames.has(nameKey)) continue;

      if (urlKey) seenUrls.add(urlKey);
      seenNames.add(nameKey);
      merged.push(product);
    }
  }

  return { products: merged, sources: allSources };
}

/** Run the unified discovery pipeline. */
export async function runUnifiedDiscovery(
  discovery: { category: string; budget?: string; requirements: string[]; preferences: string[] },
  message: string,
  providers: { gemini: DiscoveryProvider; tavily: DiscoveryProvider },
): Promise<UnifiedDiscoveryResult> {
  const maxConcurrency = 3;
  const plan = selectProviders(discovery, providers);
  const productQuery: ProductQuery = { q: message, budget: discovery.budget };

  const tasks: (() => Promise<DiscoveryResult>)[] = [];
  const providerLabels: string[] = [];

  // 1. Curated catalogue first (no network)
  if (plan.useCurated) {
    tasks.push(async () => runCuratedDiscovery(discovery, message));
    providerLabels.push("curated");
  }

  // 2. Gemini — grounded research for broader coverage
  if (plan.useGemini) {
    tasks.push(async () => providers.gemini.search(productQuery));
    providerLabels.push("gemini");
  }

  // 3. Tavily — supplementary independent discovery
  if (plan.useTavily) {
    tasks.push(async () => providers.tavily.search(productQuery));
    providerLabels.push("tavily");
  }

  // Run all selected providers with bounded concurrency. Failures are caught
  // per-task so one provider's error doesn't prevent others.
  const providerOutcomes: Array<{ provider: string; productCount: number; error?: string }> = [];

  const wrappedTasks = tasks.map((task, i) => async () => {
    try {
      const result = await task();
      providerOutcomes.push({ provider: providerLabels[i], productCount: result.products.length });
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      providerOutcomes.push({ provider: providerLabels[i], productCount: 0, error: msg.slice(0, 200) });
      return emptyResult("none", msg);
    }
  });

  const providerResults = await gate(wrappedTasks, maxConcurrency);

  const allResults: DiscoveryResult[] = [];
  for (const r of providerResults) {
    if (r.products.length > 0 || r.error) allResults.push(r);
  }

  // Merge and deduplicate across all providers.
  const { products, sources } = mergeAndDedupe(allResults);

  const usedExternalProvider = plan.useGemini || plan.useTavily;
  const satisfiedByCurated = plan.useCurated && !usedExternalProvider;

  return {
    products,
    providerResults: providerOutcomes,
    grounding: sources,
    usedExternalProvider,
    satisfiedByCurated,
  };
}

/* ProductSource returns plain listings; wrap it in the provider contract. */
export function productSourceProvider(source: ProductSource): DiscoveryProvider {
  return {
    kind: source.kind,
    reason: source.reason,
    async search(query: ProductQuery): Promise<DiscoveryResult> {
      const products = await source.search({ q: query.q, budget: query.budget });
      return {
        products,
        grounding: {
          provider: source.kind,
          searchQueries: [query.q],
          sources: products.map((p) => ({ title: p.title, url: p.url ?? "", snippet: p.snippet })),
          retrievedAt: new Date().toISOString(),
        },
      };
    },
  };
}

/** Factory: build default providers from env (or a caller-supplied source). */
export function createDefaultProviders(source: ProductSource = getProductSource()): {
  gemini: DiscoveryProvider;
  tavily: DiscoveryProvider;
} {
  return {
    gemini: getGeminiProvider(),
    tavily: productSourceProvider(source),
  };
}
