/* Simple in-memory TTL cache with hash-based keys.
   Suitable for single-instance; for multi-instance use Redis/Upstash. */
import { createHash } from "crypto";

export interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface CacheStore<T> {
  get(key: string): CacheEntry<T> | undefined;
  set(key: string, value: T, ttlMs: number): void;
  delete(key: string): boolean;
  clear(): void;
}

function createMemoryStore<T>(): CacheStore<T> {
  const map = new Map<string, CacheEntry<T>>();

  // Periodic cleanup
  if (typeof setInterval === "function") {
    setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of map.entries()) {
        if (entry.expiresAt <= now) map.delete(key);
      }
    }, 30_000).unref?.();
  }

  return {
    get(key: string) {
      const entry = map.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt <= Date.now()) {
        map.delete(key);
        return undefined;
      }
      return entry;
    },
    set(key: string, value: T, ttlMs: number) {
      map.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
    delete(key: string) {
      return map.delete(key);
    },
    clear() {
      map.clear();
    },
  };
}

/** Hash a query object into a stable cache key. */
export function hashQuery(query: unknown): string {
  const json = JSON.stringify(query, Object.keys(query as object).sort());
  return createHash("sha256").update(json).digest("hex").slice(0, 32);
}

/** Generic TTL cache. */
export class TtlCache<T> {
  private store: CacheStore<T>;
  private defaultTtlMs: number;

  constructor(defaultTtlMs = 5 * 60 * 1000) { // 5 minutes default
    this.store = createMemoryStore<T>();
    this.defaultTtlMs = defaultTtlMs;
  }

  get(key: string): T | undefined {
    return this.store.get(key)?.value;
  }

  set(key: string, value: T, ttlMs?: number): void {
    this.store.set(key, value, ttlMs ?? this.defaultTtlMs);
  }

  delete(key: string): boolean {
    return this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  /** Get or compute with caching. */
  async getOrSet(key: string, fn: () => Promise<T>, ttlMs?: number): Promise<T> {
    const cached = this.get(key);
    if (cached !== undefined) return cached;
    const value = await fn();
    this.set(key, value, ttlMs);
    return value;
  }
}

/** Tavily-specific cache instance. */
export const tavilyCache = new TtlCache<import("@/lib/agents/product-source").ProductListing[]>(5 * 60 * 1000);

/** Cached Tavily search wrapper. */
export async function cachedTavilySearch(
  query: import("@/lib/agents/product-source").ProductQuery,
  searchFn: () => Promise<import("@/lib/agents/product-source").ProductListing[]>
): Promise<import("@/lib/agents/product-source").ProductListing[]> {
  const key = `tavily:${hashQuery(query)}`;
  return tavilyCache.getOrSet(key, searchFn);
}