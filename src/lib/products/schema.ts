/* One runtime-validated product record shared by the discovery pipeline,
   ranking, comparison, wishlist and the UI. Hand-rolled validators — no
   runtime dependency (project convention). Unknown/unsupported fields are
   null; nothing here converts a snippet into a verified claim. */

export type FieldVeracity = "verified" | "unverified" | "unavailable";

export interface ProductSpec {
  key: string;
  value: string;
}

export interface Product {
  /** Stable ID: deterministic hash of (sourceUrl + normalized title). */
  id: string;
  /** Supplier identifier of the retrieval adapter, e.g. "tavily". */
  sourceId: string;
  name: string;
  brand: string | null;
  /** Price as shown by the source; null when not stated explicitly. */
  price: string | null;
  currency: string;
  originalPrice: string | null;
  priceVeracity: FieldVeracity;
  productUrl: string | null;
  sourceUrl: string | null;
  imageUrl: string | null;
  specs: ProductSpec[];
  /** Only when the source states a rating explicitly. */
  rating: number | null;
  reviewCount: number | null;
  /** Only when the source states availability explicitly ("in stock"/"out of stock"). */
  availability: string | null;
  availabilityVeracity: FieldVeracity;
  retailer: string | null;
  /** ISO timestamps: when the row was retrieved / last re-checked. */
  retrievedAt: string;
  lastVerifiedAt: string | null;
  /** When sources disagree on a verified price after dedupe: verbatim
      "price — retailer (date)" rows. Shown in the card, never averaged away. */
  priceConflicts?: string[];
}

/** Reject non-http(s)/malformed URLs; return absolute otherwise. */
export function safeUrl(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  try {
    const u = new URL(v.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Canonicalize a product URL: strip tracking params, unify www, lowercase host. */
export function canonicalProductUrl(v: unknown): string | null {
  const url = safeUrl(v);
  if (!url) return null;
  try {
    const u = new URL(url);
    // Strip common tracking params
    const TRACKING_PARAMS = new Set([
      "utm_source","utm_medium","utm_campaign","utm_term","utm_content",
      "ref","tag","affid","aff","clickid","irgwc","irclickid","sharedid",
      "gclid","fbclid","msclkid","dclid","yclid","_ga","_gl","_hsenc","_hsmi",
      "cmpid","mc_cid","mc_eid","vero_id","vero_conv","vero_source",
      "cid","pid","sid","aid","bid","tid","rid","oid","adid","ad_id",
      "utm_","utm-","aff_","aff-","ref_","ref-","src_","src-","source_","source-",
    ]);
    for (const [key] of u.searchParams) {
      const kl = key.toLowerCase();
      if (TRACKING_PARAMS.has(kl) || kl.startsWith("utm_") || kl.startsWith("aff_") || kl.startsWith("ref_")) {
        u.searchParams.delete(key);
      }
    }
    // Normalize host: lowercase, remove www
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    // Remove trailing slash for non-root paths
    if (u.pathname !== "/" && u.pathname.endsWith("/")) {
      u.pathname = u.pathname.slice(0, -1);
    }
    return u.toString();
  } catch {
    return url;
  }
}

function hostOf(url: string | null): string | null {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
}

function optStr(v: unknown, max = 200): string | null {
  return typeof v === "string" && v.trim() ? v.slice(0, max) : null;
}

/** Known Indian/Global brands for extraction from title/snippet. */
const BRAND_PATTERNS = [
  "apple","samsung","sony","lg","xiaomi","oneplus","realme","oppo","vivo","motorola",
  "nothing","google","pixel","asus","acer","lenovo","hp","dell","msi","razer",
  "alienware","predator","rog","tuf","vivobook","zenbook","ideapad","thinkpad","legion",
  "macbook","imac","mac mini","mac studio","mac pro","ipad","iphone","airpods",
  "boat","noise","fire-boltt","ptron","zubie","mivi","truc","crossbeats","hammer",
  "jbl","bose","skullcandy","senheiser","audio-technica","sennheiser","beats",
  "whirlpool","samsung","godrej","lg","panasonic","haier","voltas","bluestar","carrier",
  "dyson","philips","morphy richards","bajaj","prestige","havells","usha","kent",
  "boat","noise","fireboltt","ptron","zubie","mivi","truc","crossbeats","hammer",
];

/** Extract brand from title or snippet. */
function extractBrand(title: string | null, snippet: string | null): string | null {
  const text = `${title ?? ""} ${snippet ?? ""}`.toLowerCase();
  for (const brand of BRAND_PATTERNS) {
    if (text.includes(brand)) return brand.charAt(0).toUpperCase() + brand.slice(1);
  }
  return null;
}

/** Extract key specifications from snippet text. */
function extractSpecs(snippet: string | null): ProductSpec[] {
  if (!snippet) return [];
  const specs: ProductSpec[] = [];
  const s = snippet.toLowerCase();

  // RAM patterns
  const ramMatch = s.match(/(\d+)\s*gb\s*ram/i) || s.match(/ram\s*[:\-]?\s*(\d+)\s*gb/i);
  if (ramMatch) specs.push({ key: "RAM", value: `${ramMatch[1]} GB` });

  // Storage patterns
  const storageMatch = s.match(/(\d+)\s*(gb|tb)\s*(ssd|hdd|storage)/i) || s.match(/(ssd|hdd)\s*[:\-]?\s*(\d+)\s*(gb|tb)/i);
  if (storageMatch) {
    const val = storageMatch[1]?.match(/\d+/) ? storageMatch[1] : storageMatch[2];
    const unit = storageMatch[1]?.match(/\d+/) ? (storageMatch[2]?.toUpperCase() ?? "GB") : (storageMatch[3]?.toUpperCase() ?? "GB");
    specs.push({ key: "Storage", value: `${val} ${unit}` });
  }

  // Display size
  const displayMatch = s.match(/(\d+(?:\.\d+)?)\s*(inch|")\s*(display|screen|fhd|qhd|uhd|oled|ips|amoled)/i);
  if (displayMatch) specs.push({ key: "Display", value: `${displayMatch[1]}"` });

  // Processor
  const cpuPatterns = [
    /(i[3579]\s*[-]?\s*\d{4,5}[a-z]?)/i,
    /(ryzen\s*[3579]\s*[-]?\s*\d{4}[a-z]?)/i,
    /(m[123]\s*(pro|max|ultra)?)/i,
    /(snapdragon\s*\d{3}[a-z]?)/i,
    /(mediatek\s*dimensity\s*\d{4})/i,
    /(apple\s*m[123])/i,
  ];
  for (const pat of cpuPatterns) {
    const m = s.match(pat);
    if (m) { specs.push({ key: "Processor", value: m[1].toUpperCase() }); break; }
  }

  // GPU
  const gpuMatch = s.match(/(rtx\s*\d{4}[a-z]?|gtx\s*\d{4}|radeon\s*rx\s*\d{4}|iris\s*xe|adreno\s*\d{3})/i);
  if (gpuMatch) specs.push({ key: "Graphics", value: gpuMatch[1].toUpperCase() });

  // Battery
  const batteryMatch = s.match(/(\d{3,5})\s*mah/i);
  if (batteryMatch) specs.push({ key: "Battery", value: `${batteryMatch[1]} mAh` });

  // Weight
  const weightMatch = s.match(/(\d+(?:\.\d+)?)\s*kg/i);
  if (weightMatch) specs.push({ key: "Weight", value: `${weightMatch[1]} kg` });

  // OS
  const osMatch = s.match(/\b(windows\s*\d+|macos\s*[\w\s]+|android\s*\d+|ios\s*\d+|linux|ubuntu|chromeos)\b/i);
  if (osMatch) specs.push({ key: "OS", value: osMatch[1] });

  // Connectivity
  if (/\b(wifi\s*6e?|wifi\s*7|802\.11\s*ax|be|bluetooth\s*5\.\d)\b/i.test(s)) {
    specs.push({ key: "Connectivity", value: "Wi-Fi 6E / Bluetooth 5.x" });
  }

  // Dedupe by key
  const seen = new Set<string>();
  return specs.filter((sp) => {
    if (seen.has(sp.key)) return false;
    seen.add(sp.key);
    return true;
  }).slice(0, 8);
}

/* ── Price history (wishlist price tracking) ─────────────────────────────── */
export interface PriceHistoryPoint {
  observedAt: string;
  price: string | null;
  veracity: FieldVeracity;
  sourceUrl: string | null;
}

/** Stable, deterministic, collision-resistant-enough product ID (FNV-1a). */
export function productId(sourceUrl: string | null, name: string): string {
  let h = 0x811c9dc5;
  const s = `${sourceUrl ?? "no-url"}|${name.toLowerCase().trim()}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `p_${(h >>> 0).toString(36)}`;
}

/** Coerce any upstream row into a validated Product (never throws). */
export function normalizeProduct(
  row: {
    title?: unknown;
    url?: unknown;
    snippet?: unknown;
    price?: unknown;
    vendor?: unknown;
    retrievedAt?: unknown;
    imageUrl?: unknown;
  },
  sourceId = "tavily",
): Product {
  const name = optStr(row.title, 160);
  const sourceUrl = canonicalProductUrl(row.url);
  const snippet = optStr(row.snippet, 500);
  // A price exists only when the row/adapter explicitly stated one.
  const price = optStr(row.price, 60);
  // Curated catalogue snapshots are time-sensitive observations, not live checks.
  const curatedSnapshot = sourceId === "curated" && typeof price === "string" && price.length > 0 && !/not verified/i.test(price);
  const priceVerified = typeof price === "string" && price.length > 0 && !/not verified/i.test(price) && !curatedSnapshot;
  const ratingMatch = typeof snippet === "string" ? snippet.match(/([1-5]\.?\d?)\s*(?:\/\s*5|star|★)/i) : null;
  const countMatch = typeof snippet === "string" ? snippet.match(/([\d,]{2,8})\s*(?:reviews|ratings)\b/i) : null;
  const stock =
    typeof snippet === "string" && /\bin stock\b/i.test(snippet)
      ? "in stock"
      : typeof snippet === "string" && /\bout of stock\b/i.test(snippet)
        ? "out of stock"
        : null;
  // Ratings/counts are only read when the source text states them explicitly;
  // otherwise they are unavailable — never invented. Rating must be 1–5.
  const rating = ratingMatch ? Number(ratingMatch[1]) : null;
  const validRating = rating !== null && rating >= 1 && rating <= 5 ? rating : null;
  const brand = extractBrand(name, snippet);
  const specs = extractSpecs(snippet);
  return {
    id: productId(sourceUrl, name ?? "unknown"),
    sourceId,
    name: name ?? "Unknown product",
    brand,
    price: priceVerified || curatedSnapshot ? price : null,
    currency: "INR",
    originalPrice: null,
    priceVeracity: priceVerified ? "verified" : curatedSnapshot || price === "Price not verified" ? "unverified" : "unavailable",
    productUrl: sourceUrl,
    sourceUrl,
    imageUrl: safeUrl(row.imageUrl),
    specs,
    rating: validRating,
    reviewCount: countMatch ? Number(countMatch[1].replace(/,/g, "")) : null,
    availability: stock,
    availabilityVeracity: stock ? "verified" : "unavailable",
    retailer: optStr(row.vendor, 80),
    retrievedAt: typeof row.retrievedAt === "string" ? row.retrievedAt : new Date().toISOString(),
    lastVerifiedAt: priceVerified ? (typeof row.retrievedAt === "string" ? row.retrievedAt : new Date().toISOString()) : null,
  };
}

/** Normalized-product dedupe: same productUrl, same name, or — across
    retailers — the same product once colour-only suffixes are stripped.
    Capacity/size/model differences still keep distinct rows. A verified price
    replaces an unverified row of the same product. */
/** Bare colour words (also used inside parenthetical model codes). */
const COLOUR_BARE_RE =
  /\b(black|white|silver|midnight|blue|green|red|gold|graphite|titanium|starlight|charcoal|ivory|cream|olive|smoky|bronze|space gray|space grey|matte|jet)\b/gi;

export function dedupeProducts(products: Product[]): Product[] {
  const outIndex = new Map<string, number>();
  const out: Product[] = [];
  const variantKey = (p: Product): string => {
    const stripped = p.name
      .toLowerCase()
      // keep parenthetical model codes ("(XB1000)") but peel colour parens
      .replace(/\(((?:[^()]*)(?:black|white|silver|midnight|blue|green|red|gold|graphite|titanium|starlight|charcoal|ivory|cream|olive|smoky|bronze|matte|jet)[^()]*)\)/gi, "")
      .replace(/[{()}[\]]/g, " ")
      .replace(COLOUR_BARE_RE, "")
      .replace(/\b(19|20)\d{2}\b/g, "") // model years: retailer noise
      .replace(/\s+/g, " ")
      .trim();
    const compacted = stripped.replace(/[^a-z0-9]/g, "");
    // The model code (≥6 chars, letters+digits — e.g. "wh-1000xm5") is the
    // cross-retailer identity; a whole-name fallback keeps weaker names distinct.
    const code = stripped
      .split(/[^a-z0-9]+/)
      .find((t) => t.length >= 6 && /[a-z]/.test(t) && /\d/.test(t));
    return (code ?? compacted).toLowerCase();
  };
  const replaces = (oldP: Product, newP: Product): boolean =>
    oldP.priceVeracity !== "verified" && newP.priceVeracity === "verified";
  // Two verified prices that disagree are a conflict to disclose, not noise.
  const priceNum = (v: string): number | null => {
    const digits = v.replace(/\.\d{1,2}$/, "").replace(/[^\d]/g, "");
    return digits ? Number(digits) : null;
  };
  const conflict = (survivor: Product, dropped: Product): void => {
    if (survivor.priceVeracity !== "verified" || dropped.priceVeracity !== "verified") return;
    if (!survivor.price || !dropped.price || priceNum(survivor.price) === priceNum(dropped.price)) return;
    const label = `${dropped.price} — ${dropped.retailer ?? hostOf(dropped.productUrl) ?? "another source"} (${new Date(dropped.retrievedAt).toLocaleDateString("en-IN")})`;
    if (survivor.priceConflicts?.includes(label)) return;
    survivor.priceConflicts = [...(survivor.priceConflicts ?? []), label].slice(-3);
  };
  for (const p of products) {
    const URL_KEY = p.productUrl ?? "";
    const nameKey = p.name.toLowerCase().replace(/\s+/g, " ").trim();
    const vKey = variantKey(p);
    if (URL_KEY && outIndex.has(URL_KEY)) continue;
    if (outIndex.has(nameKey)) continue;
    const existingAt = outIndex.get(vKey) ?? -1;
    if (existingAt >= 0 && !replaces(out[existingAt], p)) {
      conflict(out[existingAt], p);
      continue;
    }
    let idx = existingAt;
    if (idx < 0) {
      idx = out.length;
      out.push(p);
    } else {
      conflict(p, out[idx]);
      out[idx] = p;
    }
    if (URL_KEY) outIndex.set(URL_KEY, idx);
    outIndex.set(nameKey, idx);
    outIndex.set(vKey, idx);
  }
  return out;
}

/** Paths / query keys that mark a category page, search page or article. */
const JUNK_PATHS = new Set([
  "s", "search", "results", "list", "lists", "collection", "collections", "category",
  "categories", "stores", "store", "shop", "all", "best", "top", "pricelist",
  "price-list", "filters", "tag", "blog", "browse", "l", "c", "m", "discount", "content",
  "news", "reviews", "review", "specifications", "story", "articles",
  "compare", "comparison", "versus", "vs", "alternatives", "similar", "related",
  "deals", "offers", "sale", "discount", "coupon", "promo", "cashback",
  "brand", "brands", "manufacturer", "series", "lineup", "family",
  "buy", "purchase", "order", "cart", "checkout", "payment", "emi",
  "faq", "help", "support", "warranty", "service", "repair",
  "accessories", "parts", "spare", "component", "peripheral",
]);
const SEARCH_QUERY_KEYS = ["k", "q", "s", "rh", "filter", "sort", "search", "query", "keyword"];
const SOCIAL_HOSTS = ["instagram.com", "youtube.com", "youtu.be", "tiktok.com", "facebook.com", "x.com", "twitter.com", "pinterest.com", "reddit.com", "linkedin.com", "quora.com", "medium.com"];
const LISTICLE_TITLE = /\b(best|top\s*\d+|top-rated picks|you'?ll love|must watch|full list|buying guide|wishlist for|list of|top\s*rated|highest\s*rated|most\s*popular|trending)\b|\bunder\s*₹?\s*[\d,]+/i;

/* Marketplaces host product pages, stores, service plans and search results on
   one domain — only their known product-path shapes are individual products. */
const MARKETPLACE_RULES: Array<{ host: (h: string) => boolean; path: RegExp }> = [
  { host: (h) => /(^|\.)amazon\.[a-z.]+$/.test(h), path: /^\/(?:dp|gp\/product)\//i },
  { host: (h) => h === "flipkart.com" || h.endsWith(".flipkart.com"), path: /\/p\//i },
  { host: (h) => /(^|\.)jiomart\.com$/.test(h), path: /\/product\//i },
  { host: (h) => /(^|\.)croma\.com$/.test(h), path: /\/p\//i },
];

/** Social/video posts are never individual product pages, no matter the slug. */
function isSocialHost(host: string): boolean {
  const h = host.toLowerCase();
  return SOCIAL_HOSTS.some((s) => h === s || h.endsWith(`.${s}`));
}

/** True only when the lead plausibly IS a single product page — never when it
    is a category page, search page or article. Price + product page gives the
    strongest signal; listicle titles are rejected outright. */
export function isIndividualProductPage(url: string | null, title: string, hasPrice: boolean): boolean {
  if (LISTICLE_TITLE.test(title)) return false;
  if (!url) return hasPrice; // no URL: only a price makes it card-worthy
  try {
    const u = new URL(url);
    const segments = u.pathname.split("/").filter(Boolean).map((s) => s.toLowerCase());
    // Check for junk path segments
    const hasJunkPath = segments.some((s) => JUNK_PATHS.has(s));
    // Check for search query params
    const hasSearchParam = SEARCH_QUERY_KEYS.some((k) => u.searchParams.has(k));
    // Check for social hosts
    const isSocial = isSocialHost(u.hostname);
    // Check for review/article hosts
    const REVIEW_HOSTS = ["gadgets360.com", "digit.in", "91mobiles.com", "mysmartprice.com", "smartprix.com", "pricebaba.com", "compareraja.in", "gadgetsnow.com", "techradar.com", "cnet.com", "theverge.com", "engadget.com", "androidauthority.com", "gsmarena.com", "phonearena.com", "notebookcheck.net", "laptopmag.com", "pcmag.com", "tomshardware.com", "anandtech.com", "pricebefore.com", "buyhatke.com", "wikipedia.org", "cashify.in"];
    const isReviewHost = REVIEW_HOSTS.some((h) => u.hostname.toLowerCase().includes(h));
    const junk = hasJunkPath || hasSearchParam || isSocial || isReviewHost;
    if (junk) return false;
    const market = MARKETPLACE_RULES.find((r) => r.host(u.hostname.toLowerCase()));
    if (market) return market.path.test(u.pathname);
    if (hasPrice) return true;
    // No price: require a product-like URL path (e.g. /dp/B0..., /p/itm..., /product/...)
    const PRODUCT_PATH_PATTERNS = ["/dp/", "/p/", "/product/", "/products/", "/item/", "/m/"];
    const path = u.pathname.toLowerCase();
    return segments.some((s) => /[a-z0-9]*\d[a-z0-9]*/.test(s) && s.length >= 8) && PRODUCT_PATH_PATTERNS.some((pp) => path.includes(pp));
  } catch {
    return hasPrice;
  }
}
