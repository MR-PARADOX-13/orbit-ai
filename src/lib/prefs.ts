/* Shopping preferences (Phase 6). Validated shape shared by the prefs panel,
   the chat pipeline and persistence. Guest mode keeps them in localStorage:
   clearly session/device-local, not synced. */

export interface ShoppingPrefs {
  country: string;
  currency: string;
  budget: string | null;
  brands: string[];
  categories: string[];
  intendedUse: string | null;
  mustHaves: string[];
  dealBreakers: string[];
  condition: "new" | "refurbished" | "either";
}

export const DEFAULT_PREFS: ShoppingPrefs = {
  country: "India",
  currency: "INR",
  budget: null,
  brands: [],
  categories: [],
  intendedUse: null,
  mustHaves: [],
  dealBreakers: [],
  condition: "either",
};

function strArr(v: unknown, max = 8): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    .map((s) => s.trim().slice(0, 60))
    .slice(0, max);
}

function optStr(v: unknown, max = 120): string | null {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
}

/** Coerce untrusted input into a validated ShoppingPrefs (never throws). */
export function parsePrefs(v: unknown): ShoppingPrefs {
  if (typeof v !== "object" || v === null) return { ...DEFAULT_PREFS };
  const o = v as Record<string, unknown>;
  const condition = o.condition === "new" || o.condition === "refurbished" ? o.condition : "either";
  return {
    country: optStr(o.country, 60) ?? DEFAULT_PREFS.country,
    currency: optStr(o.currency, 8) ?? DEFAULT_PREFS.currency,
    budget: optStr(o.budget, 40),
    brands: strArr(o.brands),
    categories: strArr(o.categories),
    intendedUse: optStr(o.intendedUse),
    mustHaves: strArr(o.mustHaves, 10),
    dealBreakers: strArr(o.dealBreakers, 10),
    condition,
  };
}

/** One-line natural summary used as extra LLM context (never claims live data). */
export function prefsLine(p: ShoppingPrefs): string | null {
  const parts: string[] = [];
  if (p.budget) parts.push(`budget ${p.budget}`);
  if (p.intendedUse) parts.push(`for ${p.intendedUse}`);
  if (p.brands.length) parts.push(`brands: ${p.brands.join(", ")}`);
  if (p.mustHaves.length) parts.push(`must-have: ${p.mustHaves.join(", ")}`);
  if (p.dealBreakers.length) parts.push(`avoid: ${p.dealBreakers.join(", ")}`);
  if (p.condition !== "either") parts.push(`${p.condition} only`);
  parts.push(`${p.country}/${p.currency}`);
  return parts.length ? `User saved profile: ${parts.join(" · ")}` : null;
}
