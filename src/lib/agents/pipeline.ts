/* ORBIT pipeline — the orchestration flow (Step 5).
   Flow: validate → orchestrator plan → (discovery) → parallel [price, reviews]
   → ranking → evidence audit → bounded revision → final answer.
   Controls: request-scoped AbortController + hard deadline, concurrency cap,
   agent-invocation budget, graceful fallbacks per phase. */

import { LLMError, redact } from "@/lib/agents/llm-client";
import { getProviderStatus } from "@/lib/agents/provider-config";
import { fallbackPlan, orchestrate } from "@/lib/agents/orchestrator";
import { fallbackDiscovery, runDiscovery } from "@/lib/agents/discovery";
import { priceHeuristicFallback, runPriceAgent } from "@/lib/agents/price-agent";
import { reviewsHeuristicFallback, runReviewsAgent } from "@/lib/agents/review-agent";
import { rankingFallback, runRankingAgent } from "@/lib/agents/ranking-agent";
import { runEvidenceAgent } from "@/lib/agents/evidence-agent";
import { composeFinalAnswer, fallbackMarkdown } from "@/lib/agents/final-answer";
import type { LLMHistoryItem } from "@/lib/agents/orchestrator-types";
import type { Plan } from "@/lib/agents/schemas";
import { standardizeCard, type ChatCard, type ChatUsageItem } from "@/lib/api-schema";
import type {
  AgentBundle,
  AgentRunMeta,
  Discovery,
  PriceComparison,
  Ranking,
  ReviewSummary,
} from "@/lib/agents/schemas";

const MAX_AGENTS_PER_REQUEST = 5;
const MAX_RANKING_REVISIONS = 2;
const MAX_CONCURRENCY = Number(process.env.ORBIT_LLM_MAX_CONCURRENCY) || 3;

export interface PipelineInput {
  message: string;
  history: LLMHistoryItem[];
}

export interface PipelineOutput {
  answer: string;
  card: ChatCard | null;
  status: "ok" | "degraded";
  /** Discrete, secret-free note for the UI (e.g. "degraded: price agent failed") */
  degradeReason: string[];
  runs: AgentRunMeta[];
  usage: ChatUsageItem[];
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

/* Concurrency gate: bounded parallel model calls per request */
export function gate<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (cursor < tasks.length) {
      const i = cursor++;
      results[i] = await tasks[i]();
    }
  });
  return Promise.all(workers).then(() => results);
}

/**
 * UI-facing card from the audited ranking.
 * specs = requirement chips (attributes), alternates = other ranked candidates.
 * Price is empty until a live product source exists (never fabricate).
 */
export function cardFromRanking(ranking: Ranking | undefined, discovery?: Discovery): ChatCard | null {
  const standardized = standardizeCard(
    ranking?.items.length
      ? {
          badge: "Assistant suggestion (demo)",
          title: ranking.items[0].title,
          price: "",
          blurb: `${ranking.items[0].why}${ranking.items[0].caution ? ` Caveat: ${ranking.items[0].caution}` : ""}`,
          specs: (discovery?.requirements ?? []).slice(0, 4),
          alternates: ranking.items.slice(1).map((it) => ({ title: it.title, why: it.why })),
          isLive: ranking.mode === "live_data",
        }
      : null,
  );
  return standardized;
}

export async function runPipeline(input: PipelineInput): Promise<PipelineOutput> {
  const message = input.message.trim().slice(0, 4000);
  const history = input.history.slice(-6);
  const ac = new AbortController();
  const deadline = setTimeout(() => ac.abort(), 90_000); // hard request deadline
  const runs: AgentRunMeta[] = [];
  const degrade: string[] = [];
  const bundle: AgentBundle = { runs };
  let status: PipelineOutput["status"] = "ok";

  try {
    getProviderStatus(); // validated at orchestrator entry

    /* 1. Plan (fallback pre-filled; upgraded when the orchestrator succeeds) */
    let plan: Plan = fallbackPlan(message);
    try {
      const r = await orchestrate(message, history, ac.signal);
      plan = r.data;
      runs.push(r.run);
    } catch (err) {
      if (err instanceof LLMError && (err.kind === "config" || err.kind === "billing" || err.kind === "timeout")) throw err;
      degrade.push("orchestrator-fallback");
      status = "degraded";
    }
    bundle.plan = plan;

    if (plan.intent === "smalltalk_or_meta") {
      return {
        answer: "Hi! I'm ORBIT AI, your shopping companion. Ask me to find or compare products — for example, “best laptop for coding under ₹80,000” — and I'll run my discovery, price and review agents against live provider data.",
        card: null,
        status: "degraded",
        degradeReason: ["smalltalk"],
        runs,
        usage: [],
      };
    }

    /* 2. Discovery (required before parallel phases) */
    let discovery: Discovery;
    try {
      const recent = history.map((h) => `${h.role}: ${h.content}`).join(" | ");
      const r = await runDiscovery(message, recent, ac.signal);
      discovery = r.data;
      runs.push(r.run);
    } catch (err) {
      if (err instanceof LLMError && (err.kind === "config" || err.kind === "billing")) throw err;
      discovery = fallbackDiscovery(message);
      degrade.push("discovery-fallback");
      status = "degraded";
    }
    bundle.discovery = discovery;

    /* 3. Parallel: price + review analysis */
    const wantsEvidence = plan.needPriceComparison || plan.needReviewAnalysis;
    let price: PriceComparison | undefined;
    let reviews: ReviewSummary | undefined;
    if (wantsEvidence) {
      const tasks: (() => Promise<void>)[] = [];
      if (plan.needPriceComparison) {
        tasks.push(async () => {
          try {
            const r = await runPriceAgent(discovery, message, ac.signal);
            price = r.data;
            runs.push(r.run);
          } catch {
            price = priceHeuristicFallback(discovery);
            degrade.push("price-fallback");
            status = "degraded";
          }
        });
      }
      if (plan.needReviewAnalysis) {
        tasks.push(async () => {
          try {
            const r = await runReviewsAgent(discovery, price, ac.signal);
            reviews = r.data;
            runs.push(r.run);
          } catch {
            reviews = reviewsHeuristicFallback(discovery);
            degrade.push("reviews-fallback");
            status = "degraded";
          }
        });
      }
      await gate(tasks, MAX_CONCURRENCY);
    }
    bundle.price = price;
    bundle.reviews = reviews;

    /* 4. Ranking + bounded evidence loop */
    let ranking: Ranking | undefined;
    let rankingRuns = 0;
    try {
      const r = await runRankingAgent(discovery, price, reviews, message, undefined, ac.signal);
      ranking = r.data;
      runs.push(r.run);
      rankingRuns++;
    } catch (err) {
      if (err instanceof LLMError && (err.kind === "config" || err.kind === "billing")) throw err;
    }

    let evidenceFlags: string[] = [];
    if (ranking) {
      let revision = 0;
      let flags: string[] = [];
      // loop guard: at most MAX_RANKING_REVISIONS audit rounds, never past agent budget
      while (rankingRuns < MAX_AGENTS_PER_REQUEST) {
        let verdict: "supported" | "partial" | "unsupported" = "partial";
        try {
          const r = await runEvidenceAgent(bundle, ranking, message, ac.signal);
          runs.push(r.run);
          verdict = r.data.verdict;
          flags = r.data.flags;
        } catch {
          flags = ["Evidence agent unavailable - presenting ranking with visible caveats."];
          verdict = "partial";
        }
        evidenceFlags = flags;
        if (verdict === "supported" || verdict === "partial") break;
        if (revision >= MAX_RANKING_REVISIONS) break; // bounded revision loop
        try {
          const r = await runRankingAgent(discovery, price, reviews, message, { attempt: revision + 1, previous: ranking, flags }, ac.signal);
          ranking = r.data;
          runs.push(r.run);
          rankingRuns++;
        } catch {
          break; // keep current ranking with caveats
        }
        revision++;
      }
    }
    if (!ranking && degrade.length) {
      ranking = rankingFallback(discovery);
      degrade.push("ranking-fallback");
    }
    bundle.ranking = ranking;

    /* 5. Final answer */
    try {
      const r = await composeFinalAnswer(bundle, message, evidenceFlags, ac.signal);
      if (r.usage) runs.push({ agent: "final-answer", model: r.model, usage: r.usage });
      else runs.push({ agent: "final-answer", model: r.model });
      return {
        answer: r.content.trim(),
        card: cardFromRanking(bundle.ranking, bundle.discovery),
        status,
        degradeReason: degrade,
        runs,
        usage: runs.map((u) => ({ agent: u.agent, model: u.model, tokens: u.usage?.completionTokens })),
      };
    } catch (err) {
      if (err instanceof LLMError && (err.kind === "config" || err.kind === "billing")) throw err;
      degrade.push("final-answer-fallback");
      return {
        answer: fallbackMarkdown(bundle as never, "Composing agent hit a provider error — showing structured guidance instead."),
        card: cardFromRanking(bundle.ranking, bundle.discovery),
        status: "degraded",
        degradeReason: degrade,
        runs,
        usage: runs.map((u) => ({ agent: u.agent, model: u.model, tokens: u.usage?.completionTokens })),
      };
    }
  } catch (err) {
    // Config/billing/timeout reached the user as a clear message
    const llm = err instanceof LLMError ? err : new LLMError("provider", redact(err));
    throw llm;
  } finally {
    clearTimeout(deadline);
  }
}
