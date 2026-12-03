/* Deterministic intent parsing + hard candidate gates. Pure functions —
   acceptance decisions are rule-based over evidence, never a model score. */

import type { Product } from "@/lib/products/schema";

export interface GateQuery {
  message: string;
  /** Strict upper limit in INR, when the user said under/below/upto. */
  budget: number | null;
  /** Model tokens the user named, compacted, e.g. "wh1000xm5". */
  models: string[];
  /** Features the user explicitly excluded ("without ANC", "not gaming"). */
  excluded?: string[];
}

export interface GateResult {
  reason: string | null;
}

/** Compact a model-ish string: lowercase, separators stripped, so "WH-1000XM5"
    equals "wh1000xm5". Comparison is containment on compacted text. */
function compact(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Extract product model tokens the user named. All rules, no guessing:
    - strong tokens: a word containing BOTH letters and digits ("WH-1000XM5",
      "S24", "M4") — extended by glue digits (≤3 chars) and Capitalized words
      ("iPhone 15 Pro" → "iphone-15-pro");
    - lowercase words and 4+ digit numbers ("2026", "25,000") never glue, so
      budgets and years never become models. */
export function modelTokens(message: string): string[] {
  const out: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length) {
      const joined = compact(run.join("-"));
      if (joined.length >= 5 && /[a-z]/.test(joined) && /\d/.test(joined)) out.push(joined);
      run = [];
    }
  };
  for (const w of message.split(/\s+/)) {
    const bare = compact(w);
    if (!bare) continue;
    const hasBoth = /[a-z]/.test(bare) && /\d/.test(bare);
    if (hasBoth) {
      flush();
      run.push(w);
      continue;
    }
    const isGlue = /^\d{1,3}$/.test(bare);
    // "iPhone"/"iPad" style names start with a lowercase i — still product names.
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

export function strictBudgetInr(budget: string | undefined): number | null {
  if (!budget || !/\b(under|below|upto|up to|less than|max)\b/i.test(budget)) return null;
  const m = budget.replace(/,/g, "").match(/(\d+(?:\.\d+)?)(\s*(?:k|lakh|l\b))?/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = m[2]?.toLowerCase().trim() ?? "";
  if (unit === "lakh" || unit === "l") return n * 100000;
  if (unit === "k") return n * 1000;
  return n;
}

/** Parse user-stated exclusions: "without ANC", "not gaming". Feature words
    only — never whole clauses. */
export function excludedFeatures(message: string): string[] {
  const out: string[] = [];
  const re = /\b(?:without|not|no)\s+([a-z][a-z0-9-]{1,20})/gi;
  for (const m of message.matchAll(re)) out.push(m[1].toLowerCase());
  return [...new Set(out)].slice(0, 5);
}

/** Words the user says should matter MOST ("prioritize battery life over GPU
    performance", "prefer Linux"). Boosted in scoring; features named after
    "over" are beatable, not excluded. */
export function prioritiesIn(message: string): string[] {
  const out: string[] = [];
  const re = /\b(?:prioriti[sz]e|prioritizing|prefer(?:ring)?|priority(?:\s+to)?|care\s+(?:about|more\s+about))\s+([^.;!]{1,80})/gi;
  for (const m of message.matchAll(re)) {
    const tail = m[1].toLowerCase();
    for (const w of tail.split(/\bover\b(?:\s+the\b)?|\brather\s+than\b|\binstead\s+of\b/)[0].split(/[^a-z0-9]+/)) {
      if (w.length > 2 && !STOPWORDS.has(w)) out.push(w);
    }
  }
  return [...new Set(out)].slice(0, 6);
}

const STOPWORDS = new Set(["the", "and", "for", "with", "more", "than", "this", "that", "when", "which", "over", "most", "from"]);

export function buildGateQuery(message: string, budgetHint?: string): GateQuery {
  /* The user's own words are the strictness record — "under ₹30,000" in the
     message is authoritative; discovery's paraphrase is only a fallback. */
  return {
    message,
    budget: strictBudgetInr(message) ?? strictBudgetInr(budgetHint),
    models: modelTokens(message),
    excluded: excludedFeatures(message),
  };
}

/** Hard gate (contract B5): a candidate violating a mandatory constraint is
    never ranked. Source-stated prices only — never inferred from a title.
    Rejection reason, or null when the candidate may compete. */
export function gateProduct(p: Product, q: GateQuery): GateResult {
  const hay = compact(`${p.name} ${p.productUrl ?? ""}`);
  for (const model of q.models) {
    if (!hay.includes(compact(model))) return { reason: `wrong model — user asked for ${model}` };
  }
  for (const ex of q.excluded ?? []) {
    if (compact(p.name).includes(ex)) return { reason: `user excluded "${ex}" and the product states it in its name` };
  }
  const m = p.price?.replace(/[^\d.]/g, "");
  if (m) {
    const priceNum = Number(m);
    if (Number.isFinite(priceNum) && priceNum > 0 && q.budget !== null && priceNum > q.budget) {
      return { reason: `over strict budget: ₹${priceNum.toLocaleString("en-IN")} > ₹${q.budget.toLocaleString("en-IN")}` };
    }
  }
  return { reason: null };
}
