/* ORBIT pipeline — the orchestration flow, now coordinated by the Mastra
   workflow (orbit-workflow.ts): spec → intent → discovery → enrichment → ranking →
   deterministic validation → recommendation. The smalltalk exit and the plan
   run remain here so agents are invoked exactly once per request, as before.
   Controls: 90s hard deadline shared with the workflow, graceful fallbacks
   per phase (inside the steps), config/billing errors surface to the route. */

import { LLMError, redact } from "@/lib/agents/llm-client";
import { getProviderStatus } from "@/lib/agents/provider-config";
import { runOrbitWorkflow } from "@/lib/agents/orbit-workflow";
import { fallbackPlan, orchestrate } from "@/lib/agents/orchestrator";
import { fallbackSpecification, runSpecificationAgent } from "@/lib/specification";
import { standardizeCard, type ChatCard, type ChatUsageItem } from "@/lib/api-schema";
import type {
  AgentBundle,
  AgentRunMeta,
  Discovery,
  PriceComparison,
  Ranking,
  ReviewSummary,
} from "@/lib/agents/schemas";
import type { LLMHistoryItem } from "@/lib/agents/orchestrator-types";
import type { ProductListing } from "@/lib/agents/product-source";
import type { Product } from "@/lib/products/schema";
import type { ShoppingPrefs } from "@/lib/prefs";
import type { Specification } from "@/lib/specification";

export interface PipelineInput {
  message: string;
  history: LLMHistoryItem[];
  /** User shopping profile (guest session or saved); advisory context only. */
  prefs?: ShoppingPrefs;
  /** Follow-up re-rank: validated candidates the client already had (compare
     panel "prioritize X"). When present, live re-search is skipped and the
     ranking recalculates over THESE candidates per the follow-up priorities. */
  products?: Product[];
}

export interface PipelineOutput {
  answer: string;
  card: ChatCard | null;
  status: "ok" | "degraded";
  /** Discrete, secret-free note for the UI (e.g. "degraded: price agent failed") */
  degradeReason: string[];
  runs: AgentRunMeta[];
  usage: ChatUsageItem[];
  /** Runtime-validated, deduped web-discovered products (leads, not verified data). */
  products: Product[];
  /** Raw retrieval sources behind the products (title/URL/snippet/time). */
  sources: ProductListing[];
  /** True when the web search returned pages but none were individual
     product pages — the UI shows an honest limited-results state instead. */
  productsLimited?: boolean;
}

/* Maps provider failures to user-facing, secret-free copy */
export function userFacingError(err: LLMError): string {
  switch (err.kind) {
    case "config":
      return err.message; // configuration guidance, no secrets
    case "timeout":
      return "The assistant took too long to respond. Please try again.";
    case "rate-limit":
      return "Rate limit reached on the AI provider. Give it a moment and retry.";
    case "auth":
      return "The AI provider rejected the configured API key (401/403). Authentication failed.";
    case "billing":
      return "AI provider rejected the request for billing or quota reasons (402). Check the provider account.";
    case "provider":
      return "The AI provider returned a server error. Please retry shortly.";
    case "network":
      return "Couldn't reach the AI provider. Check your connection and retry.";
    default:
      return "The AI provider returned an unexpected response. Please retry.";
  }
}

/* Concurrency gate: bounded parallel model calls per request — lives in
   concurrency.ts now, shared with the Mastra workflow (no import cycle). */
export { gate } from "@/lib/agents/concurrency";

/**
 * UI-facing card from the audited ranking.
 * specs = requirement chips (attributes), alternates = other ranked candidates.
 * Price is empty until a live product source exists (never fabricate).
 */
export function cardFromRanking(ranking: Ranking | undefined, discovery?: Discovery, products?: Product[]): ChatCard | null {
  const topProduct = products?.[0];
  const standardized = standardizeCard(
    ranking?.items.length
      ? {
          badge: ranking.mode === "live_data"
            ? "Web-discovered candidate (unverified lead)"
            : "Assistant suggestion (demo)",
          title: ranking.items[0].title,
          price: "",
          blurb: `${ranking.items[0].why}${ranking.items[0].caution ? ` Caveat: ${ranking.items[0].caution}` : ""}`,
          specs: (discovery?.requirements ?? []).slice(0, 4),
          alternates: ranking.items.slice(1).map((it) => ({ title: it.title, why: it.why })),
          isLive: ranking.mode === "live_data",
          imageUrl: topProduct?.imageUrl ?? null,
        }
      : null,
  );
  return standardized;
}

interface WorkflowResultShape {
  runs: AgentRunMeta[];
  degrades: string[];
  degraded: boolean;
  webLeads: ProductListing[];
  ranking?: Ranking;
  discovery: Discovery;
  plan: import("@/lib/agents/schemas").Plan;
  price?: PriceComparison;
  reviews?: ReviewSummary;
  answerDegraded: string[];
  answer: string;
  products: Product[];
  productsLimited: boolean;
  refinedQueryHint?: string;
}

export async function runPipeline(input: PipelineInput): Promise<PipelineOutput> {
  const message = input.message.trim().slice(0, 4000);
  const history = input.history.slice(-6);
  const runs: AgentRunMeta[] = [];
  const degrade: string[] = [];
  let status: PipelineOutput["status"] = "ok";

  try {
    getProviderStatus(); // validated at entry (unchanged)

    /* 1. Specification first: normalize the request into structured attributes.
       This runs before the orchestrator so the plan can use normalized data. */
    let spec: Specification;
    try {
      const r = await runSpecificationAgent(message, history, undefined);
      spec = r.data;
      runs.push(r.run);
    } catch (err) {
      if (err instanceof LLMError && (err.kind === "config" || err.kind === "billing" || err.kind === "timeout")) throw err;
      spec = fallbackSpecification(message, history);
      degrade.push("specification-fallback");
      status = "degraded";
    }

    /* 2. Plan on its own: the smalltalk exit must happen before any
       discovery/retrieval, exactly as before. The plan is then handed to the
       workflow (prePlan) so the orchestrator runs once, not twice. */
    let plan: import("@/lib/agents/schemas").Plan;
    try {
      const r = await orchestrate(message, history, undefined);
      plan = r.data;
      runs.push(r.run);
    } catch (err) {
      if (err instanceof LLMError && (err.kind === "config" || err.kind === "billing" || err.kind === "timeout")) throw err;
      plan = fallbackPlan(message);
      degrade.push("orchestrator-fallback");
      status = "degraded";
    }

    if (plan.intent === "smalltalk_or_meta") {
      return {
        answer: "Hi! I'm ORBIT AI, your shopping companion. Ask me to find or compare products — for example, “best laptop for coding under ₹80,000” — and I'll run my discovery, price and review agents against live provider data.",
        card: null,
        status: "degraded",
        degradeReason: ["smalltalk"],
        runs,
        usage: [],
        products: [],
        sources: [],
      };
    }

    /* 3–6. The Mastra workflow coordinates discovery, enrichment, ranking,
       deterministic validation and the final recommendation. Steps reuse the
       existing ORBIT agents and pure functions — see orbit-workflow.ts. */
    const out = await runOrbitWorkflow({
      message,
      history: history.map((h) => ({ role: h.role, content: h.content })),
      prefs: input.prefs,
      products: input.products,
      deadlineAt: Date.now() + 90_000,
      prePlan: plan,
      preSpec: spec,
    });
    if (out.status !== "success") {
      const err = (out as { error?: unknown }).error;
      if (err instanceof LLMError && (err.kind === "config" || err.kind === "billing" || err.kind === "timeout")) throw err;
      throw new LLMError("provider", String(redact(out)));
    }
    const r = out.result as unknown as WorkflowResultShape;
    runs.push(...r.runs);
    degrade.push(...r.degrades);
    if (r.degraded || r.degrades.length || r.answerDegraded.length) status = "degraded";
    degrade.push(...r.answerDegraded);
    /* Surface actionable refinement hint when search returned only category pages */
    if (r.productsLimited && r.refinedQueryHint) {
      degrade.push(`refinement: ${r.refinedQueryHint}`);
    }
    const bundle: AgentBundle = {
      runs,
      plan: r.plan as never,
      discovery: r.discovery,
      price: r.price,
      reviews: r.reviews,
      ranking: r.ranking,
      webLeads: r.webLeads,
    };
    return {
      answer: r.answer,
      card: cardFromRanking(bundle.ranking, bundle.discovery, r.products),
      status,
      degradeReason: degrade,
      runs,
      usage: runs.map((u) => ({ agent: u.agent, model: u.model, tokens: u.usage?.completionTokens })),
      products: r.products,
      productsLimited: r.productsLimited,
      sources: r.webLeads,
    };
  } catch (err) {
    // Config/billing/timeout reached the user as a clear message
    const llm = err instanceof LLMError ? err : new LLMError("provider", redact(err));
    throw llm;
  }
}
