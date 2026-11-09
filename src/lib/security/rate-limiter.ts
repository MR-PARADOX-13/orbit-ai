/* In-memory rate limiter with sliding window.
   No external deps; suitable for single-instance or sticky-session deployments. */
import { headers } from "next/headers";

export interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
  keyPrefix?: string;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  totalHits: number;
}

interface WindowEntry {
  hits: number;
  resetAt: number;
}

/** Per-process in-memory store. */
const store = new Map<string, WindowEntry>();

/** Clean up expired entries periodically. */
if (typeof setInterval === "function") {
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of store.entries()) {
      if (entry.resetAt <= now) store.delete(key);
    }
  }, 60_000).unref?.();
}

/** Get client IP from request headers (works on Vercel/Next.js). */
export async function getClientIp(req: Request): Promise<string> {
  const h = await headers();
  // Vercel/Next.js headers
  const forwarded = h.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  const realIp = h.get("x-real-ip");
  if (realIp) return realIp;
  // Fallback
  return "unknown";
}

/** Check and increment rate limit for a key. */
export function checkRateLimit(key: string, config: RateLimitConfig): RateLimitResult {
  const now = Date.now();
  const windowMs = config.windowMs;
  const maxRequests = config.maxRequests;
  const prefixedKey = `${config.keyPrefix ?? "rl"}:${key}`;

  let entry = store.get(prefixedKey);
  if (!entry || entry.resetAt <= now) {
    entry = { hits: 0, resetAt: now + windowMs };
    store.set(prefixedKey, entry);
  }

  entry.hits += 1;
  const allowed = entry.hits <= maxRequests;
  const remaining = Math.max(0, maxRequests - entry.hits);

  return {
    allowed,
    remaining,
    resetAt: entry.resetAt,
    totalHits: entry.hits,
  };
}

/** Rate limit middleware for /api/chat. */
export async function rateLimitChat(req: Request): Promise<RateLimitResult> {
  const ip = await getClientIp(req);
  return checkRateLimit(ip, {
    windowMs: 60_000, // 1 minute
    maxRequests: 20,  // 20 requests/minute per IP
    keyPrefix: "chat",
  });
}

/** Create rate limit response headers. */
export function rateLimitHeaders(result: RateLimitResult): Record<string, string> {
  return {
    "X-RateLimit-Limit": "20",
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(Math.ceil(result.resetAt / 1000)),
    "Retry-After": result.allowed ? "" : String(Math.ceil((result.resetAt - Date.now()) / 1000)),
  };
}