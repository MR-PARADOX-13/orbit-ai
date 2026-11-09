/* Normalized product-requirements schema for the Specification Agent.
   Pure functions — no model calls. Extends Discovery with explicit attributes,
   uncertainty tracking, and category-specific constraints. */

export interface Specification {
  /** Canonical category: "laptop" | "smartphone" | "headphones" | "gadgets" | "other" */
  category: string;
  /** Strict upper budget in INR (from "under ₹X" / "below X" / "max X"). */
  budgetInr: number | null;
  /** Currency — currently INR only, kept for future extensibility. */
  currency: string;
  /** Must-have constraints extracted from user language ("16 GB RAM", "ANC", "OLED"). */
  mustHave: NormalizedConstraint[];
  /** Nice-to-have preferences ("prefer lightweight", "like macOS"). */
  preferences: NormalizedConstraint[];
  /** Explicit exclusions ("without ANC", "not gaming", "no touchscreen"). */
  exclusions: NormalizedConstraint[];
  /** Requirements the user mentioned but with ambiguous phrasing — flagged for clarification. */
  uncertain: UncertainRequirement[];
  /** User-stated priorities ("prioritize battery over GPU"). */
  priorities: string[];
  /** Detected model tokens the user named ("WH-1000XM5", "iPhone 15 Pro"). */
  modelTokens: string[];
  /** Intended use case if mentioned ("coding", "gaming", "travel", "office"). */
  intendedUse: string | null;
  /** Condition preference if mentioned ("new", "refurbished", "either"). */
  condition: "new" | "refurbished" | "either" | null;
  /** Raw user message for traceability. */
  rawMessage: string;
}

/** A normalized constraint with explicit attribute, operator, and value. */
export interface NormalizedConstraint {
  /** Canonical attribute key (category-specific, see ATTRIBUTE_MAP). */
  attribute: string;
  /** Human-readable original phrase. */
  original: string;
  /** Operator: "eq" | "gte" | "lte" | "contains" | "bool" */
  operator: "eq" | "gte" | "lte" | "contains" | "bool";
  /** Numeric value when applicable (RAM in GB, storage in GB, screen in inches, etc.). */
  value?: number;
  /** String value for categorical/boolean constraints. */
  stringValue?: string;
  /** Confidence 0–1: how certain the extraction is. */
  confidence: number;
  /** Source span in the original message for debugging. */
  span?: { start: number; end: number };
}

/** An uncertain requirement that needs clarification. */
export interface UncertainRequirement {
  original: string;
  reason: "ambiguous_unit" | "conflicting" | "missing_value" | "unknown_attribute";
  suggestions: string[];
}

/** Category-specific attribute normalization map.
    Keys are canonical attributes; values are patterns to match in user text. */
export const ATTRIBUTE_MAP: Record<string, Record<string, AttributePattern>> = {
  laptop: {
    ram: { patterns: ["ram", "memory"], unit: "gb", type: "numeric", aliases: ["ddr4", "ddr5"] },
    storage: { patterns: ["storage", "ssd", "hdd", "hard drive"], unit: "gb", type: "numeric" },
    screenSize: { patterns: ["screen size", "display size", "inch"], unit: "inch", type: "numeric" },
    cpu: { patterns: ["processor", "cpu", "chip", "i5", "i7", "i9", "m1", "m2", "m3", "ryzen 5", "ryzen 7", "ryzen 9"], unit: null, type: "categorical" },
    gpu: { patterns: ["gpu", "graphics", "video card", "rtx", "gtx", "dedicated graphics", "integrated graphics"], unit: null, type: "categorical" },
    weight: { patterns: ["weight", "light", "heavy", "portable", "ultrabook"], unit: "kg", type: "numeric" },
    batteryLife: { patterns: ["battery life", "battery", "hours"], unit: "hours", type: "numeric" },
    os: { patterns: ["windows", "macos", "linux", "chrome os"], unit: null, type: "categorical" },
    touchscreen: { patterns: ["touchscreen", "touch screen", "2-in-1", "convertible"], unit: null, type: "boolean" },
    keyboard: { patterns: ["keyboard", "backlit", "mechanical"], unit: null, type: "categorical" },
    ports: { patterns: ["port", "usb-c", "thunderbolt", "hdmi", "sd card"], unit: null, type: "categorical" },
    refreshRate: { patterns: ["refresh rate", "refresh", "hz", "144hz", "60hz", "120hz", "240hz"], unit: "hz", type: "numeric" },
    resolution: { patterns: ["resolution", "4k", "1080p", "1440p", "qhd", "fhd"], unit: null, type: "categorical" },
  },
  smartphone: {
    storage: { patterns: ["storage", "gb", "tb"], unit: "gb", type: "numeric" },
    ram: { patterns: ["ram", "memory"], unit: "gb", type: "numeric" },
    screenSize: { patterns: ["screen", "display", "inch"], unit: "inch", type: "numeric" },
    battery: { patterns: ["battery", "mah"], unit: "mah", type: "numeric" },
    camera: { patterns: ["camera", "megapixel", "mp", "zoom", "ultrawide", "telephoto"], unit: "mp", type: "numeric" },
    os: { patterns: ["android", "ios", "iphone"], unit: null, type: "categorical" },
    "5g": { patterns: ["5g"], unit: null, type: "boolean" },
    dualSim: { patterns: ["dual sim", "esim"], unit: null, type: "boolean" },
    refreshRate: { patterns: ["refresh", "hz", "120hz", "90hz", "60hz"], unit: "hz", type: "numeric" },
    charging: { patterns: ["charging", "fast charge", "wireless charge"], unit: "w", type: "numeric" },
  },
  headphones: {
    type: { patterns: ["over-ear", "on-ear", "in-ear", "earbud", "headphone", "headset"], unit: null, type: "categorical" },
    anc: { patterns: ["anc", "noise cancel", "noise cancelling", "active noise"], unit: null, type: "boolean" },
    wireless: { patterns: ["wireless", "bluetooth", "wired", "true wireless", "twp"], unit: null, type: "boolean" },
    batteryLife: { patterns: ["battery", "hours", "playback"], unit: "hours", type: "numeric" },
    codec: { patterns: ["ldac", "aptx", "aac", "sbc", "codec"], unit: null, type: "categorical" },
    driver: { patterns: ["driver", "mm"], unit: "mm", type: "numeric" },
    waterproof: { patterns: ["waterproof", "ipx", "sweat", "water resistant"], unit: null, type: "boolean" },
    multipoint: { patterns: ["multipoint", "multi-point", "dual connection"], unit: null, type: "boolean" },
  },
  gadgets: {
    /* Generic fallback — category-specific maps take precedence */
  },
};

/** Pattern definition for attribute extraction. */
export interface AttributePattern {
  patterns: string[];
  unit: string | null;
  type: "numeric" | "categorical" | "boolean";
  aliases?: string[];
}

/** Category keywords for classification. */
export const CATEGORY_KEYWORDS: Record<string, string[]> = {
  laptop: ["laptop", "notebook", "macbook", "ultrabook", "chromebook", "gaming laptop"],
  headphones: ["headphone", "headset", "earbud", "earphone", "airpods", "twp", "true wireless", "in-ear", "over-ear", "on-ear"],
  smartphone: ["phone", "smartphone", "iphone", "android", "mobile", "cellphone"],
  gadgets: ["tablet", "watch", "smartwatch", "monitor", "keyboard", "mouse", "speaker", "camera", "tv", "console", "gadget"],
};

/** Extract strict budget in INR from a string. Returns null if not a strict upper bound. */
export function extractBudgetInr(text: string | undefined | null): number | null {
  if (!text) return null;
  const m = text
    .replace(/,/g, "")
    .match(/\b(?:under|below|upto|up to|less than|max|maximum|at most)\s*(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(k|lakh|l\b)?/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = m[2]?.toLowerCase().trim() ?? "";
  if (unit === "lakh" || unit === "l") return n * 100000;
  if (unit === "k") return n * 1000;
  return n;
}

/** Extract currency from text (currently INR only). */
export function extractCurrency(text: string): string {
  if (/₹|rs\.?|inr|rupee/i.test(text)) return "INR";
  if (/\$|usd|dollar/i.test(text)) return "USD";
  if (/€|eur|euro/i.test(text)) return "EUR";
  if (/£|gbp|pound/i.test(text)) return "GBP";
  return "INR"; // default
}

/** Normalize condition preference. */
export function extractCondition(text: string): "new" | "refurbished" | "either" | null {
  if (/\brefurbished?\b|\brefurb\b/i.test(text)) return "refurbished";
  if (/\bnew\b(?!\w*refurb)/i.test(text) && !/brand.new/i.test(text)) return "new";
  if (/either|don't care|any condition/i.test(text)) return "either";
  return null;
}

/** Extract intended use case. */
export function extractIntendedUse(text: string): string | null {
  const uses = [
    "coding", "programming", "development", "gaming", "video editing", "video edit",
    "photo editing", "photo edit", "design", "graphic design", "3d", "rendering",
    "office", "work", "business", "student", "study", "school", "college",
    "travel", "portable", "commute", "everyday", "daily", "casual",
    "music", "audio", "listening", "call", "meeting", "conference",
  ];
  const lower = text.toLowerCase();
  for (const use of uses) {
    if (lower.includes(use)) return use;
  }
  return null;
}

/** Category classification from text. */
export function classifyCategory(text: string): string {
  const lower = text.toLowerCase();
  for (const [cat, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    if (keywords.some((k) => lower.includes(k))) return cat;
  }
  return "gadgets";
}

/** Extract model tokens using the same logic as intent.ts. */
export function extractModelTokens(message: string): string[] {
  const out: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length) {
      const joined = run.join("-").toLowerCase().replace(/[^a-z0-9]/g, "");
      if (joined.length >= 5 && /[a-z]/.test(joined) && /\d/.test(joined)) out.push(joined);
      run = [];
    }
  };
  for (const w of message.split(/\s+/)) {
    const bare = w.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!bare) continue;
    const hasBoth = /[a-z]/.test(bare) && /\d/.test(bare);
    // Allow short alphanumeric tokens like "M3", "S24", "M4" as standalone models
    const isShortModel = hasBoth && bare.length >= 2 && bare.length <= 4 && !/^\d+$/.test(bare);
    if (hasBoth || isShortModel) {
      // If we have a run of capital words and find a short model, extend the run
      if (isShortModel && run.length > 0 && run.every((rw) => /^[a-z]?[A-Z][A-Za-z0-9]*$/.test(rw))) {
        run.push(w);
        flush();
      } else {
        flush();
        run.push(w);
        if (isShortModel) flush();
      }
      continue;
    }
    const isGlue = /^\d{1,3}$/.test(bare);
    const isCapitalWord = /^[a-z]?[A-Z][A-Za-z0-9]*$/.test(w);
    if (run.length && (isGlue || isCapitalWord)) {
      run.push(w);
      continue;
    }
    flush();
    if (isCapitalWord && !isGlue) run.push(w);
  }
  flush();
  return [...new Set(out)].slice(0, 4);
}

/** Extract priorities from text. */
export function extractPriorities(message: string): string[] {
  const out: string[] = [];
  const re = /\b(?:prioriti[sz]e|prioritizing|prefer(?:ring)?|priority(?:\s+to)?|care\s+(?:about|more\s+about))\s+([^.;!]{1,80})/gi;
  const STOPWORDS = new Set(["the", "and", "for", "with", "more", "than", "this", "that", "when", "which", "over", "most", "from"]);
  for (const m of message.matchAll(re)) {
    const tail = m[1].toLowerCase();
    for (const w of tail.split(/\bover\b(?:\s+the\b)?|\brather\s+than\b|\binstead\s+of\b/)[0].split(/[^a-z0-9]+/)) {
      if (w.length > 2 && !STOPWORDS.has(w)) out.push(w);
    }
  }
  return [...new Set(out)].slice(0, 6);
}

/** Extract exclusions from text. */
export function extractExclusions(message: string): string[] {
  const out: string[] = [];
  const re = /\b(?:without|not|no)\s+([a-z][a-z0-9-]{1,20})/gi;
  for (const m of message.matchAll(re)) out.push(m[1].toLowerCase());
  return [...new Set(out)].slice(0, 5);
}