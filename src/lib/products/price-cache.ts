/* Price verification cache.
   Verified prices are reused for up to 30 minutes; failed/unknown lookups are
   cached only briefly so a temporarily-unavailable price is retried soon.
   Explicit user-requested refresh (force: true) bypasses the cache. */

import { TtlCache } from "@/lib/security/cache";

export interface PricePoint {
  price: string | null;
  veracity: "verified" | "unverified" | "unavailable";
  sourceUrl: string | null;
  observedAt: string;
}

const PRICE_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const FAILED_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes — never cache failures indefinitely

export const priceCache = new TtlCache<PricePoint>(PRICE_CACHE_TTL_MS);

export function priceCacheKey(query: string): string {
  return `price:${query.trim().toLowerCase()}`;
}

export function getCachedPrice(query: string): PricePoint | undefined {
  return priceCache.get(priceCacheKey(query));
}

export function setCachedPrice(query: string, point: PricePoint): void {
  priceCache.set(priceCacheKey(query), point, point.price ? PRICE_CACHE_TTL_MS : FAILED_CACHE_TTL_MS);
}

export function invalidatePrice(query: string): void {
  priceCache.delete(priceCacheKey(query));
}

export function isPriceFresh(query: string): boolean {
  return priceCache.get(priceCacheKey(query)) !== undefined;
}
