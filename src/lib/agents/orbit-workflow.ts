/* ORBIT orchestration on Mastra (@mastra/core).
   One workflow, seven steps, every step reusing the existing ORBIT functions —
   no duplicated agents, no new credentials, no new env vars. The deterministic
   phases (hard constraints, budget filtering, numerical ranking) stay pure code
   from intent.ts / scoring.ts; the workflow only coordinates the order and the
   data contracts between steps.

   Graph:
      spec ─▶ intent ─▶ discover ─▶ enrich ─▶ rank ─▶ validate ─▶ recommend
      (LLM)   (LLM)    (Tavily or   (LLM x2,   (LLM +    (pure +     (LLM, with
               (cached       shared)    audit     images)     deterministic
                re-rank)                loop)                 fallback)

   Behavior contract preserved: per-phase fallbacks degrade instead of
   crashing; only config/billing/timeout LLMErrors propagate to the route. */
import { z } from "zod";
import { createWorkflow, createStep } from "@mastra/core/workflows";
import { Mastra } from "@mastra/core";
import { LLMError } from "@/lib/agents/llm-client";
import { gate } from "@/lib/agents/concurrency";
import { fallbackPlan, orchestrate } from "@/lib/agents/orchestrator";
import { fallbackDiscovery, runDiscovery } from "@/lib/agents/discovery";
import { priceHeuristicFallback, runPriceAgent } from "@/lib/agents/price-agent";
import { reviewsHeuristicFallback, runReviewsAgent } from "@/lib/agents/review-agent";
import { rankingFallback, runRankingAgent } from "@/lib/agents/ranking-agent";
import { runEvidenceAgent } from "@/lib/agents/evidence-agent";
import { composeFinalAnswer, fallbackMarkdown } from "@/lib/agents/final-answer";
import { runSpecificationAgent, fallbackSpecification, type Specification } from "@/lib/specification";
import { getProductSource, type ProductListing, retailerSpecificQueries, searchRetailers } from "@/lib/agents/product-source";
import { createDefaultProviders, runUnifiedDiscovery } from "@/lib/providers/unified-discovery";
import { normalizeProduct, dedupeProducts, isIndividualProductPage, type Product } from "@/lib/products/schema";
import { buildGateQuery, gateProduct, prioritiesIn, modelTokens } from "@/lib/products/intent";
import { fetchProductImage } from "@/lib/products/extract-image";
import { fetchProductData, type ExtractedProduct } from "@/lib/products/page-extract";
import { scoreRank } from "@/lib/products/scoring";
import { prefsLine, type ShoppingPrefs } from "@/lib/prefs";
import type { AgentRunMeta, Discovery, Plan, PriceComparison, Ranking, ReviewSummary } from "@/lib/agents/schemas";

const MAX_AGENTS_PER_REQUEST = 5;
const MAX_RANKING_REVISIONS = 2;
/* Concurrency cap shared with the legacy pipeline */
const MAX_CONCURRENCY = Number(process.env.ORBIT_LLM_MAX_CONCURRENCY) || 3;

export interface WorkflowInput {
  message: string;
  history: { role: "user" | "assistant"; content: string }[];
  prefs?: ShoppingPrefs;
  /** Follow-up re-rank: validated candidates to re-rank without re-searching. */
  products?: Product[];
  /** Millisecond epoch deadline shared by every step (parity with the old
      pipeline hard deadline). */
  deadlineAt: number;
  /** Plan computed once in the pipeline (smalltalk exit + single agent budget).
      When present, the intent step skips the orchestrator LLM call. */
  prePlan?: Plan;
  /** Pre-computed specification from the pipeline (single invocation). */
  preSpec?: Specification;
}

/** Deadline as LLMError "timeout" — the same degradation path as before. */
function pastDeadline(deadlineAt: number): LLMError | null {
  return Date.now() > deadlineAt ? new LLMError("timeout", "workflow deadline exceeded") : null;
}

/* Permissive boundary schemas: complex ORBIT types are stable TS interfaces;
   Zod guards step orderality and the required spine fields. */
// Typed boundary schemas: the ORBIT TS interfaces ARE the contract; Zod
// guards the spine (message/deadline/order) while carrying the exact types.
const isObj = (v: unknown): boolean => typeof v === "object" && v !== null;
const isArr = (v: unknown): boolean => Array.isArray(v);
const orUndef = (guard: (v: unknown) => boolean) => (v: unknown): boolean => v === undefined || guard(v);

const zRuns = z.custom<AgentRunMeta[]>(isArr).default([]);
const zPlan = z.custom<Plan>(isObj);
const zSpec = z.custom<Specification>(isObj);
const zDiscovery = z.custom<Discovery>(isObj);
const zListing = z.custom<ProductListing>(isObj);
const zProduct = z.custom<Product>(isObj);
const zPriceOpt = z.custom<PriceComparison | undefined>(orUndef(isObj));
const zReviewsOpt = z.custom<ReviewSummary | undefined>(orUndef(isObj));
const zRankingOpt = z.custom<Ranking | undefined>(orUndef(isObj));

/* One payload carried by every step: the whole workflow context travels
   through each step's schema, so any step can read any prior phase's data. */
const zPayload = z.object({
  // request spine
  message: z.string(),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() })).default([]),
  prefs: z.custom<ShoppingPrefs | undefined>(orUndef(isObj)),
  products: z.array(zProduct).default([]),
  deadlineAt: z.number(),
  prePlan: zPlan.optional(),
  preSpec: zSpec.optional(),
  // evolving context (spec step fills spec, intent step fills plan/discovery)
  spec: zSpec.optional(),
  plan: zPlan.optional(),
  discovery: zDiscovery.optional(),
  runs: zRuns,
  degrades: z.array(z.string()).default([]),
  degraded: z.boolean().default(false),
  webLeads: z.array(zListing).default([]),
  reRankCandidates: z.array(zProduct).default([]),
  price: zPriceOpt,
  reviews: zReviewsOpt,
  ranking: zRankingOpt,
  evidenceFlags: z.array(z.string()).default([]),
  productsLimited: z.boolean().default(false),
  answer: z.string().optional(),
  answerDegraded: z.array(z.string()).default([]),
  refinedQueryHint: z.string().optional(),
}).passthrough();

const specStep = createStep({
  id: "spec",
  description: "Normalize user request into structured specification (category, budget, constraints, preferences)",
  inputSchema: zPayload,
  outputSchema: zPayload,
  execute: async ({ inputData }) => {
    const { message, history, deadlineAt, preSpec } = inputData;
    const runs: AgentRunMeta[] = [];
    const degrades: string[] = [];
    let degraded = false;

    let spec: Specification;
    if (preSpec) {
      spec = preSpec;
    } else if (pastDeadline(deadlineAt)) {
      spec = fallbackSpecification(message, history);
      degrades.push("specification-fallback");
      degraded = true;
    } else {
      try {
        const r = await runSpecificationAgent(message, history, undefined);
        spec = r.data;
        runs.push(r.run);
      } catch (err) {
        if (err instanceof LLMError && (err.kind === "config" || err.kind === "billing" || err.kind === "timeout")) throw err;
        spec = fallbackSpecification(message, history);
        degrades.push("specification-fallback");
        degraded = true;
      }
    }
    return { ...inputData, spec, runs, degrades, degraded };
  },
});

const intentStep = createStep({
  id: "intent",
  description: "Plan + structured intent extraction (orchestrator + deterministic discovery from spec)",
  inputSchema: zPayload,
  outputSchema: zPayload,
  execute: async ({ inputData }) => {
    const { message, history, deadlineAt, spec } = inputData;
    const runs: AgentRunMeta[] = [];
    const degrades: string[] = [];
    let degraded = false;

    let plan: Plan = (inputData.prePlan as Plan | undefined) ?? fallbackPlan(message);
    if (inputData.prePlan) {
      // handed over by the pipeline: orchestrator already ran (single invocation)
    } else if (pastDeadline(deadlineAt)) {
      degrades.push("orchestrator-fallback");
      degraded = true;
    } else {
      try {
        const r = await orchestrate(message, history, undefined);
        plan = r.data;
        runs.push(r.run);
      } catch (err) {
        if (err instanceof LLMError && (err.kind === "config" || err.kind === "billing" || err.kind === "timeout")) throw err;
        degrades.push("orchestrator-fallback");
        degraded = true;
      }
    }

    // Discovery: derive deterministically from specification (no separate LLM call).
    // Specification already has: mustHave→requirements, preferences, budgetInr, category, modelTokens, intendedUse, exclusions.
    const prefs = (inputData.prefs ?? null) as ShoppingPrefs | null;
    const prefLine = prefs ? prefsLine(prefs) : null;
    const specLine = spec ? buildSpecLine(spec) : null;
    let discovery: Discovery;
    if (pastDeadline(deadlineAt)) {
      discovery = fallbackDiscovery(message);
      degrades.push("discovery-fallback");
      degraded = true;
    } else if (spec) {
      // Build Discovery from Specification - no LLM needed
      discovery = {
        requirements: spec.mustHave.map((c) => c.original),
        preferences: spec.preferences.map((c) => c.original),
        budget: spec.budgetInr ? `under ₹${spec.budgetInr.toLocaleString("en-IN")}` : (prefs?.budget ?? undefined),
        category: spec.category !== "other" ? spec.category : "gadgets",
      };
      runs.push({ agent: "discovery", model: "deterministic-from-spec", skipped: true, usedFallbackHeuristic: true });
    } else {
      // Fallback to discovery agent if no spec (shouldn't happen)
      try {
        const recent = history.map((h) => `${h.role}: ${h.content}`).join(" | ");
        const contextParts = [recent];
        if (prefLine) contextParts.push(prefLine);
        if (specLine) contextParts.push(specLine);
        const r = await runDiscovery(message, contextParts.join(" | "), undefined);
        discovery = r.data;
        runs.push(r.run);
      } catch (err) {
        if (err instanceof LLMError && (err.kind === "config" || err.kind === "billing")) throw err;
        discovery = fallbackDiscovery(message);
        degrades.push("discovery-fallback");
        degraded = true;
      }
    }
    // Saved-profile budget fills in when discovery couldn't extract one.
    if (!discovery.budget && prefs?.budget) discovery.budget = prefs.budget;
    // Spec budget is authoritative (from user's own words)
    if (!discovery.budget && spec?.budgetInr) discovery.budget = `under ₹${spec.budgetInr.toLocaleString("en-IN")}`;
    // Spec category overrides discovery if more specific
    if (spec?.category && spec.category !== "other") discovery.category = spec.category;
    return { ...inputData, plan, discovery, runs, degrades, degraded };
  },
});

function buildSpecLine(spec: Specification): string {
  const parts: string[] = [];
  if (spec.budgetInr) parts.push(`budget under ₹${spec.budgetInr.toLocaleString("en-IN")}`);
  if (spec.intendedUse) parts.push(`for ${spec.intendedUse}`);
  if (spec.condition && spec.condition !== "either") parts.push(`${spec.condition} only`);
  if (spec.mustHave.length) parts.push(`must-have: ${spec.mustHave.map((c) => c.original).join(", ")}`);
  if (spec.preferences.length) parts.push(`prefer: ${spec.preferences.map((c) => c.original).join(", ")}`);
  if (spec.exclusions.length) parts.push(`avoid: ${spec.exclusions.map((c) => c.original).join(", ")}`);
  if (spec.modelTokens.length) parts.push(`model: ${spec.modelTokens.join(", ")}`);
  if (spec.priorities.length) parts.push(`priorities: ${spec.priorities.join(", ")}`);
  return parts.length ? `Spec: ${parts.join(" · ")}` : "";
}

const discoverStep = createStep({
  id: "discover",
  description: "One shared Tavily retrieval — or a follow-up re-rank over cached candidates (no re-search)",
  inputSchema: zPayload,
  outputSchema: zPayload,
  execute: async ({ inputData }) => {
    const { deadlineAt, message } = inputData;
    const discovery: Discovery = inputData.discovery ?? fallbackDiscovery(message);
    const reRankCandidates: Product[] = (inputData.products ?? []).map((p) => ({ ...(p as Product) }));
    const webLeads: ProductListing[] = [];
    const { runs, degrades } = inputData;
    let degraded = inputData.degraded;
    let refinedQueryHint: string | undefined;

    if (pastDeadline(deadlineAt)) {
      degrades.push("live web search failed (product source error) — continuing without web leads");
      degraded = true;
      return { ...inputData, runs, degrades, degraded, webLeads, reRankCandidates, refinedQueryHint };
    }
    const src = getProductSource();
    if (src.kind === "none") {
      if (src.reason && src.reason !== "not-configured") {
        degrades.push(`product-source unavailable (${src.reason})`);
        degraded = true;
      }
    } else if (reRankCandidates.length) {
      // Same validated candidates, recalc — not a fresh verbal round.
      runs.push({ agent: "re-rank", model: `client:${reRankCandidates.length} cached candidates` });
    } else {
      try {
        /* Curated catalogue first for covered categories (smartphones), with
           Tavily/Gemini supplementing for breadth. */
        const unified = await runUnifiedDiscovery(discovery, message, createDefaultProviders(src));
        webLeads.push(...unified.products);
        if (!webLeads.length) {
          degrades.push("live web search returned no results — heuristic guidance only");
          degraded = true;
        } else {
          /* Check if ALL leads are category/listicle pages (not individual products).
             If so, extract model tokens/brands from titles to suggest a refined query. */
          const individualCount = webLeads.filter((l) =>
            l.title && l.url && isIndividualProductPage(l.url, l.title, Boolean(l.price) && l.price !== "Price not verified")
          ).length;
          if (individualCount === 0 && webLeads.length > 0) {
            // Initial search returned only category/listicle pages — mark degraded.
            degrades.push("live web search returned only category/listicle pages — no individual product pages found");
            degraded = true;
            // Extract model tokens and brands from category page titles
            const tokens = new Set<string>();
            for (const lead of webLeads) {
              if (lead.title) {
                const mt = modelTokens(lead.title);
                for (const t of mt) tokens.add(t);
                // Also grab capitalized brand-like words
                const brands = lead.title.match(/\b[A-Z][a-z]{2,}\b/g) ?? [];
                for (const b of brands) tokens.add(b.toLowerCase());
              }
            }
            const modelList = [...tokens];
            // Run retailer-specific follow-up queries to find individual product pages.
            // Bounded to 2 queries to respect Tavily free-tier rate limits.
            const retailerQueries = retailerSpecificQueries(discovery, modelList);
            if (retailerQueries.length) {
              try {
                const retailerLeads = await searchRetailers(src, retailerQueries, undefined);
                const individualRetailerLeads = retailerLeads.filter((l) =>
                  l.title && l.url && isIndividualProductPage(l.url, l.title, Boolean(l.price) && l.price !== "Price not verified")
                );
                if (individualRetailerLeads.length) {
                  webLeads.push(...individualRetailerLeads);
                  degrades.push("retailer-specific queries found individual product pages");
                } else {
                  degrades.push("retailer-specific queries returned no individual product pages");
                }
              } catch {
                degrades.push("retailer-specific queries errored — falling back to refinement hint");
              }
            }
            // Fall through to refined query hint construction below
            const suggestions = modelList.slice(0, 3);
            if (suggestions.length) {
              refinedQueryHint = `Try a more specific search: "${suggestions.join('" or "')}" — or name a retailer like "Flipkart" or "Amazon".`;
            } else {
              refinedQueryHint = "Try naming a specific model (e.g., 'Sony WH-1000XM5') or a retailer (e.g., 'Flipkart').";
            }
          }
        }
      } catch {
        degrades.push("live web search failed (product source error) — continuing without web leads");
        degraded = true      }
    }
    return { ...inputData, runs, degrades, degraded, webLeads, reRankCandidates, refinedQueryHint };
  },
});

const enrichStep = createStep({
  id: "enrich",
  description: "Parallel price + review analysis under the shared concurrency cap (existing agents)",
  inputSchema: zPayload,
  outputSchema: zPayload,
  execute: async ({ inputData }) => {
    const { webLeads, deadlineAt, message } = inputData;
    const discovery: Discovery = inputData.discovery ?? fallbackDiscovery(message);
    const { runs, degrades } = inputData;
    let degraded = inputData.degraded;
    let price: PriceComparison | undefined = (inputData as { price?: PriceComparison }).price;
    let reviews: ReviewSummary | undefined;

    const wantsEvidence = inputData.plan?.needPriceComparison === true || inputData.plan?.needReviewAnalysis === true;
    if (wantsEvidence && !pastDeadline(deadlineAt)) {
      const tasks: (() => Promise<void>)[] = [];
      if (inputData.plan?.needPriceComparison) {
        tasks.push(async () => {
          try {
            const r = await runPriceAgent(discovery, message, webLeads, undefined);
            price = r.data;
            runs.push(r.run);
          } catch {
            price = priceHeuristicFallback(discovery);
            degrades.push("price-fallback");
            degraded = true;
          }
        });
      }
      if (inputData.plan?.needReviewAnalysis) {
        tasks.push(async () => {
          try {
            const r = await runReviewsAgent(discovery, price, undefined);
            reviews = r.data;
            runs.push(r.run);
          } catch {
            reviews = reviewsHeuristicFallback(discovery);
            degrades.push("reviews-fallback");
            degraded = true;
          }
        });
      }
      await gate(tasks, MAX_CONCURRENCY);
    }
    return { ...inputData, runs, degrades, degraded, price, reviews };
  },
});

const rankStep = createStep({
  id: "rank",
  description: "Ranking agent + bounded evidence-audit revision loop (existing agents)",
  inputSchema: zPayload,
  outputSchema: zPayload,
  execute: async ({ inputData }) => {
    const { webLeads, deadlineAt, message, plan, price, reviews } = inputData;
    const discovery: Discovery = inputData.discovery ?? fallbackDiscovery(message);
    const { runs, degrades } = inputData;
    let degraded = inputData.degraded;
    let ranking: Ranking | undefined = (inputData as { ranking?: Ranking }).ranking;
    let evidenceFlags: string[] = [];

    let rankingRuns = 0;
    if (pastDeadline(deadlineAt)) {
      degrades.push("ranking-fallback");
      degraded = true;
    } else {
      try {
        const r = await runRankingAgent(discovery, price, reviews, message, undefined, webLeads, undefined);
        ranking = r.data;
        runs.push(r.run);
        rankingRuns++;
      } catch (err) {
        if (err instanceof LLMError && (err.kind === "config" || err.kind === "billing")) throw err;
      }

      if (ranking) {
        let revision = 0;
        let flags: string[] = [];
        while (rankingRuns < MAX_AGENTS_PER_REQUEST) {
          let verdict: "supported" | "partial" | "unsupported" = "partial";
          try {
            const bundle = { plan, discovery, price, reviews, ranking, webLeads };
            const r = await runEvidenceAgent(bundle as never, ranking, message, undefined);
            runs.push(r.run);
            verdict = r.data.verdict;
            flags = r.data.flags;
          } catch {
            flags = ["Evidence agent unavailable - presenting ranking with visible caveats."];
            verdict = "partial";
          }
          evidenceFlags = flags;
          if (verdict === "supported" || verdict === "partial") break;
          if (revision >= MAX_RANKING_REVISIONS) break;
          try {
            const r = await runRankingAgent(discovery, price, reviews, message, { attempt: revision + 1, previous: ranking, flags }, webLeads, undefined);
            ranking = r.data;
            runs.push(r.run);
            rankingRuns++;
          } catch {
            break; // keep current ranking with caveats
          }
          revision++;
        }
      }
      if (!ranking && degrades.length) {
        ranking = rankingFallback(discovery);
        degrades.push("ranking-fallback");
      }
    }
    return { ...inputData, runs, degrades, degraded, ranking, evidenceFlags };
  },
});

const validateStep = createStep({
  id: "validate",
  description: "Deterministic validation: normalize → hard gates → budget filter → dedupe → weighted scoring → own-page images",
  inputSchema: zPayload,
  outputSchema: zPayload,
  execute: async ({ inputData }) => {
    const { webLeads, deadlineAt, message } = inputData;
    const discovery: Discovery = inputData.discovery ?? fallbackDiscovery(message);
    const reRankCandidates = (inputData.reRankCandidates ?? []) as Product[];
    /* Normalized + deduped rows; only individual product pages become cards —
       category/search/article pages remain raw sources. */
    const leadRows: Product[] = reRankCandidates.length
      ? reRankCandidates
      : webLeads
          /* Curated catalogue rows carry no URL by design; live leads need one. */
          .filter((l) => l.title && (l.url || !l.isLive))
          .map((l) => normalizeProduct(l, l.url ? getProductSource().kind : "curated"))
          .filter((p) => p.name !== "Unknown product");
    /* Hard constraints BEFORE ranking (a mandatory-constraint violator never
       ranks, never masquerades as a match). */
    const gateQ = buildGateQuery(message, discovery.budget);
    const gated = leadRows
      .map((p) => ({ p, gate: gateProduct(p, gateQ) }))
      .filter((g) => g.gate.reason === null)
      .map((g) => g.p);
    const validProducts = dedupeProducts(gated.filter((p) => isIndividualProductPage(p.productUrl ?? null, p.name, p.price !== null))).slice(0, 5);
    const priorities = prioritiesIn(message);
    const productsLimited = validProducts.length === 0 && leadRows.length > 0;

    /* Verify each surviving candidate against its own product page.
       Fetch bounded, short-timeout; a blocked or non-HTML page keeps the
       honest lead data intact (never crashes, never fabricates). */
    const now = new Date().toISOString();
    let products: Product[] = validProducts;
    if (products.length && !pastDeadline(deadlineAt)) {
      const pageTasks = products.map((p) => async () => {
        if (!p.productUrl) return p;
        const ext = await fetchProductData(p.productUrl, undefined).catch(() => undefined);
        if (!ext) return p;
        const merged: Product = { ...p };
        if (ext.price && ext.currency) {
          merged.price = `${ext.currency} ${ext.price}`;
          merged.priceVeracity = "verified";
          merged.lastVerifiedAt = now;
        }
        if (ext.brand && !merged.brand) merged.brand = ext.brand;
        if (ext.rating !== null) merged.rating = ext.rating;
        if (ext.reviewCount !== null) merged.reviewCount = ext.reviewCount;
        if (ext.availability) {
          merged.availability = ext.availability;
          merged.availabilityVeracity = "verified";
        }
        if (ext.imageUrl) merged.imageUrl = ext.imageUrl;
        const seenKeys = new Set(merged.specs.map((s) => s.key));
        for (const s of ext.specs) {
          if (!seenKeys.has(s.key)) {
            merged.specs.push(s);
            seenKeys.add(s.key);
          }
        }
        return merged;
      });
      const verified = await gate(pageTasks, 3);
      products = verified;
    }

    const ranked = products.length
      ? scoreRank(products, discovery.requirements, discovery.budget, discovery.category, undefined, priorities).map((r) => r.product)
      : products;

    /* Real product images from each product's OWN page (JSON-LD / og:image).
       Only fetch for products still missing an image; parallel, capped;
       failures keep the honest placeholder. */
    if (ranked.length && !pastDeadline(deadlineAt)) {
      await Promise.all(
        ranked
          .filter((p) => !p.imageUrl && p.productUrl)
          .slice(0, 5)
          .map(async (p) => {
            const c = await fetchProductImage(p.productUrl as string, undefined).catch(() => undefined);
            if (c) p.imageUrl = c.url;
          }),
      );
    }
    return { ...inputData, products: ranked, productsLimited };
  },
});

const recommendStep = createStep({
  id: "recommend",
  description: "Final recommendation from validated evidence (existing final-answer agent + deterministic fallback)",
  inputSchema: zPayload,
  outputSchema: zPayload,
  execute: async ({ inputData }) => {
    const bundle = {
      plan: inputData.plan,
      discovery: inputData.discovery,
      price: inputData.price,
      reviews: inputData.reviews,
      ranking: inputData.ranking,
      webLeads: inputData.webLeads,
    };
    const { message, deadlineAt } = inputData;
    let answer: string;
    const answerDegraded: string[] = [];
    const refinementHint = inputData.refinedQueryHint;
    if (pastDeadline(deadlineAt)) {
      answer = fallbackMarkdown(bundle as never, "Composing agent hit a provider error — showing structured guidance instead.", refinementHint);
      answerDegraded.push("final-answer-fallback");
    } else {
      try {
        const r = await composeFinalAnswer(bundle as never, message, inputData.evidenceFlags, undefined, refinementHint);
        answer = r.content.trim();
        const { runs } = inputData;
        runs.push({ agent: "final-answer", model: r.model, ...(r.usage ? { usage: r.usage } : {}) });
      } catch (err) {
        if (err instanceof LLMError && (err.kind === "config" || err.kind === "billing")) throw err;
        answer = fallbackMarkdown(bundle as never, "Composing agent hit a provider error — showing structured guidance instead.", refinementHint);
        answerDegraded.push("final-answer-fallback");
      }
    }
    return { ...inputData, answer, answerDegraded };
  },
});

export const orbitWorkflow = createWorkflow({
  id: "orbit-shopping",
  description: "ORBIT shopping: spec → intent → discovery → enrichment → ranking → validation → recommendation",
  inputSchema: zPayload,
  outputSchema: zPayload,
})
  .then(specStep)
  .then(intentStep)
  .then(discoverStep)
  .then(enrichStep)
  .then(rankStep)
  .then(validateStep)
  .then(recommendStep)
  .commit();

/** Module singleton — stateless run (no storage), no new credentials. */
export const orbitMastra = new Mastra({
  workflows: { orbit: orbitWorkflow },
});

export async function runOrbitWorkflow(input: WorkflowInput) {
  const run = await orbitWorkflow.createRun();
  return run.start({
    inputData: {
      message: input.message,
      history: input.history,
      prefs: input.prefs,
      products: input.products ?? [],
      deadlineAt: input.deadlineAt,
      prePlan: input.prePlan,
      preSpec: input.preSpec,
      runs: [],
      degrades: [],
      degraded: false,
      webLeads: [],
      reRankCandidates: [],
      evidenceFlags: [],
      answerDegraded: [],
      productsLimited: false,
      plan: input.prePlan,
      discovery: undefined,
      spec: undefined,
      price: undefined,
      reviews: undefined,
      ranking: undefined,
      refinedQueryHint: undefined,
    },
  });
}