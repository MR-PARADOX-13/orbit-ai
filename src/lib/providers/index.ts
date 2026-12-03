/* Shared discovery-provider interface.
   All discovery providers (Gemini with Google Search grounding, Tavily,
   curated catalogue) return normalized evidence and candidate product
   information through this contract. Provider failures degrade gracefully
   and never crash the discovery workflow.
*/

import type { ProductListing } from "@/lib/agents/product-source";

/** Query sent to any discovery provider. */
export interface ProductQuery {
  q: string;
  budget?: string;
}

/** A single source reference returned with grounding metadata. */
export interface SourceReference {
  title: string;
  url: string;
  snippet?: string;
}

/** Grounding metadata describing what a provider retrieved and from where. */
export interface GroundingInfo {
  provider: "none" | "gemini" | "tavily" | "serpapi" | "googlecse" | "curated";
  searchQueries: string[];
  sources: SourceReference[];
  retrievedAt: string;
}

/** Normalized result from any discovery provider. */
export interface DiscoveryResult {
  products: ProductListing[];
  grounding: GroundingInfo;
  error?: string;
}

/** Capability of a discovery provider. */
export interface DiscoveryProvider {
  kind: "none" | "gemini" | "tavily" | "serpapi" | "googlecse" | "curated";
  /** Human-readable reason when kind === "none" (e.g. "API key not set"). */
  reason?: string;
  search(query: ProductQuery, signal?: AbortSignal): Promise<DiscoveryResult>;
}

/** Empty result used when a provider is unavailable or returns nothing. */
export function emptyResult(
  kind: DiscoveryProvider["kind"],
  reason?: string,
): DiscoveryResult {
  return {
    products: [],
    grounding: {
      provider: kind,
      searchQueries: [],
      sources: [],
      retrievedAt: new Date().toISOString(),
    },
    error: reason,
  };
}
