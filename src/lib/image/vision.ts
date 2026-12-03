/* Image-based discovery (Phase 11) — interface + validated adapter.
   No free vision provider is configured in this environment; until one is
   (e.g. a locally runnable model behind ORBIT_VISION_URL), uploads are
   validated and then answered with an explicit not-configured response. */

export const IMAGE_LIMITS = { maxBytes: 5 * 1024 * 1024, types: ["image/jpeg", "image/png", "image/webp"] };

export interface ImageSearchResult {
  ok: boolean;
  label: string;
  attributes: string[];
}

export function validateImage(file: { type: string; size: number }): { ok: true } | { ok: false; reason: string } {
  if (!IMAGE_LIMITS.types.includes(file.type)) return { ok: false, reason: "Only JPEG, PNG or WebP images are supported." };
  if (file.size <= 0) return { ok: false, reason: "The image appears to be empty." };
  if (file.size > IMAGE_LIMITS.maxBytes) return { ok: false, reason: "Image is larger than 5 MB." };
  return { ok: true };
}

/** Configurable vision provider hook. Free/local when available. */
export function getVisionProvider(env: Record<string, string | undefined> = process.env): { kind: "none"; reason: string } | { kind: "http"; url: string; key?: string; model?: string } {
  const url = env.ORBIT_VISION_URL;
  if (!url) return { kind: "none", reason: "No vision provider configured. Set ORBIT_VISION_URL (a free, locally runnable image-caption service works)." };
  return { kind: "http", url, key: env.ORBIT_VISION_API_KEY, model: env.ORBIT_VISION_MODEL };
}

export async function describeImage(buffer: Buffer, mime: string): Promise<ImageSearchResult> {
  const vp = getVisionProvider();
  if (vp.kind === "none") {
    return { ok: false, label: vp.reason, attributes: [] };
  }
  try {
    const res = await fetch(vp.url, {
      method: "POST",
      headers: { "content-type": mime, ...(vp.key ? { authorization: `Bearer ${vp.key}` } : {}) },
      body: new Uint8Array(buffer),
    });
    if (!res.ok) return { ok: false, label: `Vision provider returned HTTP ${res.status}.`, attributes: [] };
    const data = (await res.json()) as { description?: string; attributes?: unknown };
    return {
      ok: true,
      label: typeof data.description === "string" ? data.description.slice(0, 200) : "Product image analyzed",
      attributes: Array.isArray(data.attributes) ? data.attributes.filter((x): x is string => typeof x === "string").slice(0, 8) : [],
    };
  } catch {
    return { ok: false, label: "Vision provider could not be reached; try again or describe the product in text.", attributes: [] };
  }
}
