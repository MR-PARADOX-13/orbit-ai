/* Input sanitization for untrusted content (Tavily snippets, web sources).
   Prevents prompt injection and limits token bloat.
   Also provides SSRF protection for outbound URL fetching.
*/

const MAX_SNIPPET_LENGTH = 400;
export const MAX_URL_LENGTH = 400;
const MAX_TITLE_LENGTH = 160;

/** Sanitize a string for safe inclusion in LLM prompts. */
export function sanitizeForPrompt(input: unknown, maxLen = MAX_SNIPPET_LENGTH): string {
  if (typeof input !== "string") return "";
  // Remove potential prompt injection patterns
  let s = input
    .replace(/```[\s\S]*?```/g, "") // code fences
    .replace(/`[^`]*`/g, "") // inline code
    .replace(/\[\[.*?\]\]/g, "") // double brackets
    .replace(/\{\{.*?\}\}/g, "") // double braces
    .replace(/<<.*?>>/g, "") // angle brackets
    .replace(/<script[\s\S]*?<\/script>/gi, "") // script tags
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "") // iframes
    .replace(/javascript:/gi, "blocked:") // javascript: URLs
    .replace(/data:/gi, "blocked:") // data: URLs
    .replace(/\bon\w+\s*=/gi, "") // event handlers
    .replace(/\b(eval|Function|setTimeout|setInterval)\s*\(/gi, "blocked(") // dangerous functions
    .trim();

  // Truncate
  if (s.length > maxLen) s = s.slice(0, maxLen) + "…";
  return s;
}

/** Sanitize Tavily snippet specifically. */
export function sanitizeTavilySnippet(snippet: string | undefined): string {
  return sanitizeForPrompt(snippet, MAX_SNIPPET_LENGTH);
}

/** Private/reserved IP ranges (RFC 1918, RFC 5735, RFC 6598, etc.) that must
   never be contacted for outbound fetching. Prevents SSRF attacks. */
const PRIVATE_IP_PATTERNS: RegExp[] = [
  /^127\./,           // Loopback
  /^10\./,            // RFC 1918 private
  /^192\.168\./,      // RFC 1918 private
  /^172\.(1[6-9]|2[0-9]|3[0-1])\./,  // RFC 1918 private
  /^169\.254\./,      // Link-local
  /^0\.0\.0\.0/,      // This network
  /^240\./,           // Reserved
  /^224\./,           // Multicast
  /^::1$/,            // IPv6 loopback
  /^fe80:/,           // IPv6 link-local
  /^fc00:/,           // IPv6 unique local
  /^::ffff:(127\.)/,  // IPv4-mapped IPv6 loopback
  /^::ffff:(10\.)/,   // IPv4-mapped IPv6 private
  /^::ffff:(192\.168\.)/,  // IPv4-mapped IPv6 private
  /^::ffff:(172\.(1[6-9]|2[0-9]|3[0-1])\.)/,  // IPv4-mapped IPv6 private
];

/** Check if a hostname resolves to a private/reserved IP address.
   Does NOT perform DNS resolution — checks the literal string form only.
   For full SSRF protection, DNS resolution should also be checked at fetch time.
*/
export function isPrivateIp(host: string): boolean {
  const hostLower = host.toLowerCase();
  return PRIVATE_IP_PATTERNS.some((p) => p.test(hostLower));
}

/** Check if a URL is safe for outbound fetching.
   Rejects non-http(s) schemes, private/reserved IPs, and malformed URLs.
*/
export function isSafeUrl(url: unknown): boolean {
  if (typeof url !== "string") return false;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    if (isPrivateIp(u.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

/** Sanitize URL for safe inclusion. Rejects private/reserved IPs (SSRF). */
export function sanitizeUrl(url: unknown): string {
  if (typeof url !== "string") return "";
  try {
    const u = new URL(url);
    // Only allow http/https
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    // Reject private/reserved IPs (SSRF protection)
    if (isPrivateIp(u.hostname)) return "";
    // Truncate
    if (u.toString().length > MAX_URL_LENGTH) return u.toString().slice(0, MAX_URL_LENGTH) + "…";
    return u.toString();
  } catch {
    return "";
  }
}

/** Sanitize title for safe inclusion. */
export function sanitizeTitle(title: unknown): string {
  if (typeof title !== "string") return "";
  return sanitizeForPrompt(title, MAX_TITLE_LENGTH);
}

/** Sanitize a full ProductListing for LLM consumption. */
export function sanitizeProductListing(listing: {
  title?: string;
  url?: string;
  snippet?: string;
  price?: string;
  vendor?: string;
}): {
  title: string;
  url: string;
  snippet: string;
  price: string;
  vendor: string;
} {
  return {
    title: sanitizeTitle(listing.title),
    url: sanitizeUrl(listing.url),
    snippet: sanitizeTavilySnippet(listing.snippet),
    price: typeof listing.price === "string" ? sanitizeForPrompt(listing.price, 60) : "",
    vendor: typeof listing.vendor === "string" ? sanitizeForPrompt(listing.vendor, 60) : "",
  };
}

/** Sanitize array of ProductListings. */
export function sanitizeProductListings(listings: Array<{
  title?: string;
  url?: string;
  snippet?: string;
  price?: string;
  vendor?: string;
}>): Array<{
  title: string;
  url: string;
  snippet: string;
  price: string;
  vendor: string;
}> {
  return listings.slice(0, 5).map(sanitizeProductListing);
}