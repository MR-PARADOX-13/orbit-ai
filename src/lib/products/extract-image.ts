/* Image extraction from a product's own page — og:image and JSON-LD
   Product.image, per the metadata contract. No LLM, no fabricated URLs: an
   image must be metadata the SOURCE PAGE states. Provenance is trivially
   correct (same URL as the card). */

export interface ImageCandidate {
  url: string;
  w: number | null;
  h: number | null;
}

const IMG_EXT_RE = /\.(jpe?g|png|webp|avif|gif)([?#]|$)/i;
const JUNK_IMG_RE = /(^|[^a-z0-9])(1x1|pixel|tracking|beacon|logo|sprite|icon|placeholder|loading|spinner|avatar|badge|banner|px)[^a-z0-9]/i;
const IMG_PATH_SCHEME_RE = /^https?:\/\//i;

/** Reject non-http(s) URLs and junk candidates (tracking pixels, logos,
    sprites, icons, placeholders) before any use. */
export function isUsableProductImage(c: ImageCandidate): boolean {
  if (!IMG_PATH_SCHEME_RE.test(c.url) || c.url.startsWith("data:") || c.url.startsWith("blob:")) return false;
  if (!IMG_EXT_RE.test(c.url)) return false;
  if (JUNK_IMG_RE.test(c.url)) return false;
  if (c.w !== null && c.h !== null && (c.w < 120 || c.h < 120)) return false;
  return true;
}

/** Resolve relative URLs against the product page URL and drop unusable
    candidates. Accepts string | string[] | {url,width,height}-ish. */
export function normalizeImageUrl(
  v: string | string[] | Record<string, unknown> | null | undefined,
  pageUrl: string,
): ImageCandidate[] {
  if (!v) return [];
  const out: ImageCandidate[] = [];
  const tryOne = (u: unknown, w: number | null, h: number | null) => {
    if (typeof u !== "string" || !u.trim()) return;
    let abs: string;
    try {
      abs = new URL(u.trim(), pageUrl).toString();
    } catch {
      return;
    }
    out.push({ url: abs, w, h });
  };
  if (Array.isArray(v)) for (const item of v) tryOne(item, null, null);
  else if (typeof v === "object" && v !== null) {
    const o = v as Record<string, unknown>;
    const w = typeof o.width === "number" ? o.width : null;
    const h = typeof o.height === "number" ? o.height : null;
    tryOne(o.url ?? o.content, w, h);
  } else tryOne(v, null, null);
  return out.filter(isUsableProductImage);
}

/** Pick the first usable structured-image candidate from raw metadata values. */
export function pickImage(
  metaValues: (string | string[] | Record<string, unknown> | null | undefined)[],
  pageUrl: string,
): ImageCandidate | undefined {
  for (const v of metaValues) {
    const cands = normalizeImageUrl(v, pageUrl);
    if (cands.length) return cands[0];
  }
  return undefined;
}

/** Scan one fetched product page (string HTML) for its product image. Order of
    preference: JSON-LD Product.image (incl. arrays and ImageObject), then
    og:image (+ og:image:width/height). Never fetches anything itself. */
export function extractFromHtml(html: string, pageUrl: string): ImageCandidate | undefined {
  if (!html || !pageUrl) return undefined;
  const jsonLd: (string | string[] | Record<string, unknown> | null)[] = [];
  const scriptRe = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([^<]*?)<\/script>/gi;
  for (const m of html.matchAll(scriptRe)) {
    try {
      const o: unknown = JSON.parse(m[1]);
      const stack: unknown[] = [o];
      while (stack.length) {
        const n = stack.pop();
        if (Array.isArray(n)) {
          stack.push(...n);
        } else if (n && typeof n === "object") {
          const rec = n as Record<string, unknown>;
          const t = rec["@type"];
          if (typeof t === "string" && /product/i.test(t) && rec.image) jsonLd.push(rec.image as string | string[] | Record<string, unknown>);
          if (Array.isArray(rec["@graph"])) stack.push(rec["@graph"]);
        }
      }
    } catch {
      // malformed JSON-LD ignored
    }
  }
  const fromLd = pickImage(jsonLd, pageUrl);
  if (fromLd) return fromLd;

  const meta = (prop: string): string | null => {
    const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, "i");
    const alt = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, "i");
    const m = html.match(re) ?? html.match(alt);
    return m ? m[1] : null;
  };
  return pickImage([meta("og:image"), meta("twitter:image")], pageUrl);
}

/** Fetch the card's own product page and extract its real product image.
    Plain GET, honest and small: 6s cap, 300 KB cap, one pass. No retries, no
    header spoofing, no hotlink-protection bypass — a failure yields null and
    the card keeps its placeholder. */
export async function fetchProductImage(
  productUrl: string,
  signal?: AbortSignal,
): Promise<ImageCandidate | undefined> {
  const timeout = AbortSignal.timeout(6000);
  const merged = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await fetch(productUrl, { signal: merged, redirect: "follow" });
  } catch {
    return undefined;
  }
  if (!res.ok) return undefined;
  const reader = res.body?.getReader();
  let html = "";
  if (reader) {
    const decoder = new TextDecoder();
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
      if (done || !value) break;
      size += value.byteLength;
      html += decoder.decode(value, { stream: true });
      if (size > 300_000) {
        void reader.cancel();
        break;
      }
    }
  } else {
    html = (await res.text().catch(() => "")).slice(0, 300_000);
  }
  return extractFromHtml(html, res.url || productUrl);
}
