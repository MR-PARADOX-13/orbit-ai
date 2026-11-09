/* Input sanitization for untrusted content (Tavily snippets, web sources).
   Prevents prompt injection and limits token bloat. */

const MAX_SNIPPET_LENGTH = 400;
const MAX_URL_LENGTH = 400;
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

/** Sanitize URL for safe inclusion. */
export function sanitizeUrl(url: unknown): string {
  if (typeof url !== "string") return "";
  try {
    const u = new URL(url);
    // Only allow http/https
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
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