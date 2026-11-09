/* Structured JSON contract between agents. Every agent output is validated
   with a tiny hand-rolled validator (no runtime dep). */

export interface AgentRunMeta {
  agent: string;
  model: string;
  usage?: { promptTokens?: number; completionTokens?: number };
  skipped?: boolean;
  usedFallbackHeuristic?: boolean;
}

/* ── Orchestrator plan ───────────────────────────────────────────────────── */
export interface Plan {
  intent: "shopping_request" | "general_shopping_advice" | "smalltalk_or_meta";
  needPriceComparison: boolean;
  needReviewAnalysis: boolean;
  useDiscoveryAgent: boolean;
  brief: string;
}

/* ── Discovery ───────────────────────────────────────────────────────────── */
export interface Discovery {
  requirements: string[];
  preferences: string[];
  budget?: string;
  category: string;
}

/* ── Price ───────────────────────────────────────────────────────────────── */
export interface PriceFinding {
  product: string;
  price: string;
  vendor?: string;
  isLive: boolean;
}
export interface PriceComparison {
  mode: "heuristic_checklist" | "live_data";
  findings: PriceFinding[];
  guidance: string[];
}

/* ── Reviews ─────────────────────────────────────────────────────────────── */
export interface ReviewSummary {
  mode: "heuristic_checklist" | "live_data";
  pros: string[];
  cons: string[];
  guidance: string[];
}

/* ── Ranking ─────────────────────────────────────────────────────────────── */
export interface RankingItem {
  rank: number;
  title: string;
  why: string;
  caution: string;
}
export interface Ranking {
  mode: "heuristic_checklist" | "live_data";
  items: RankingItem[];
}

/* ── Evidence ────────────────────────────────────────────────────────────── */
export interface EvidenceCheck {
  verdict: "supported" | "partial" | "unsupported";
  flags: string[];
}

/* ── Final payload ───────────────────────────────────────────────────────── */
export interface FinalAnswer {
  markdown: string;
}

export interface AgentBundle {
  plan?: Plan;
  discovery?: Discovery;
  price?: PriceComparison;
  reviews?: ReviewSummary;
  ranking?: Ranking;
  evidence?: EvidenceCheck;
  /** Web-search leads (title/url/snippet) from the single shared live search. */
  webLeads?: import("@/lib/agents/product-source").ProductListing[];
  runs: AgentRunMeta[];
}

/* ── Tiny schema validators (pure) ──────────────────────────────────────── */

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function strArr(v: unknown, max = 8): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is string => typeof x === "string")
    .map((s) => s.slice(0, 300))
    .slice(0, max);
}
function optStr(v: unknown, max = 200): string | undefined {
  return typeof v === "string" && v.trim() ? v.slice(0, max) : undefined;
}

export function parsePlan(raw: string): Plan {
  const d = JSON.parse(raw) as unknown;
  if (!isObj(d)) throw new Error("plan: not an object");
  const intent = d.intent;
  return {
    intent:
      intent === "shopping_request" || intent === "smalltalk_or_meta"
        ? intent
        : "general_shopping_advice",
    needPriceComparison: d.needPriceComparison === true,
    needReviewAnalysis: d.needReviewAnalysis === true,
    useDiscoveryAgent: d.useDiscoveryAgent === true,
    brief: optStr(d.brief, 400) ?? "",
  };
}

export function parseDiscovery(raw: string): Discovery {
  const d = JSON.parse(raw) as unknown;
  if (!isObj(d)) throw new Error("discovery: not an object");
  return {
    requirements: strArr(d.requirements, 6),
    preferences: strArr(d.preferences, 6),
    budget: optStr(d.budget),
    category: optStr(d.category, 60) ?? "general",
  };
}

export function parsePrice(raw: string): PriceComparison {
  const d = JSON.parse(raw) as unknown;
  if (!isObj(d)) throw new Error("price: not an object");
  const findings = Array.isArray(d.findings) ? d.findings : [];
  const mode: PriceComparison["mode"] = d.mode === "live_data" ? "live_data" : "heuristic_checklist";
  return {
    mode,
    // Honest-data rule: findings from heuristic mode can never claim to be live,
    // regardless of what the model asserted
    findings: findings.slice(0, 4).map((f: unknown) => {
      const o = isObj(f) ? f : {};
      return {
        product: optStr(o.product, 120) ?? "",
        price: optStr(o.price, 60) ?? "",
        vendor: optStr(o.vendor, 60),
        isLive: mode === "live_data" && o.isLive === true,
      };
    }),
    guidance: strArr(d.guidance, 5),
  };
}

export function parseReviews(raw: string): ReviewSummary {
  const d = JSON.parse(raw) as unknown;
  if (!isObj(d)) throw new Error("reviews: not an object");
  return {
    mode: d.mode === "live_data" ? "live_data" : "heuristic_checklist",
    pros: strArr(d.pros, 5),
    cons: strArr(d.cons, 5),
    guidance: strArr(d.guidance, 5),
  };
}

export function parseRanking(raw: string): Ranking {
  const d = JSON.parse(raw) as unknown;
  if (!isObj(d)) throw new Error("ranking: not an object");
  const items = Array.isArray(d.items) ? d.items : [];
  return {
    mode: d.mode === "live_data" ? "live_data" : "heuristic_checklist",
    items: items.slice(0, 3).map((it: unknown, i: number) => {
      const o = isObj(it) ? it : {};
      return {
        rank: typeof o.rank === "number" ? o.rank : i + 1,
        title: optStr(o.title, 120) ?? "Candidate",
        why: optStr(o.why, 300) ?? "",
        caution: optStr(o.caution, 300) ?? "",
      };
    }),
  };
}

export function parseEvidence(raw: string): EvidenceCheck {
  const d = JSON.parse(raw) as unknown;
  if (!isObj(d)) throw new Error("evidence: not an object");
  const v = d.verdict;
  return {
    verdict: v === "supported" || v === "unsupported" ? v : "partial",
    flags: strArr(d.flags, 5),
  };
}

