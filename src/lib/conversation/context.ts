/* Conversation context — structured state preserved across turns.
   Only dimensions the user changes are updated; earlier requirements are
   never silently discarded. Clarifying questions are tracked to avoid
   asking the same question repeatedly.
*/

import type { ShoppingPrefs } from "@/lib/prefs";
import type { Priority } from "@/lib/products/curated-types";

/** Conversation context — everything ORBIT remembers about the user's
   shopping journey. Stored client-side and sent with each request.
*/
export interface ConversationContext {
  /** Current product category (smartphone, laptop, headphones, etc.) */
  category: string | null;
  /** User's budget constraint (e.g. "under ₹20000") */
  budget: string | null;
  /** Currency (INR, USD, etc.) */
  currency: string | null;
  /** Priorities the user named (camera, gaming, battery, etc.) */
  priorities: Priority[];
  /** Mandatory constraints (must-haves) */
  mustHaves: string[];
  /** Excluded brands or products */
  excluded: string[];
  /** Current shortlist of product IDs (from discovery) */
  shortlist: string[];
  /** Product references the user has mentioned ("the first one", "that Samsung") */
  productReferences: Array<{ reference: string; productId?: string }>;
  /** Current comparison selection (2-4 product IDs) */
  comparison: string[];
  /** User's saved preferences (advisory) */
  prefs: ShoppingPrefs | null;
  /** Questions already asked (to avoid repetition) */
  askedQuestions: string[];
  /** Last updated timestamp */
  updatedAt: string;
}

/** Essential dimensions required before making recommendations. */
const ESSENTIAL_DIMS = ["category", "budget"] as const;

/** Questions for each essential dimension. */
const CLARIFYING_QUESTIONS: Record<string, string> = {
  category: "What type of product are you looking for? (e.g. smartphone, laptop, headphones)",
  budget: "What's your budget? (e.g. under ₹20,000)",
};

/** Create an empty conversation context. */
export function createContext(): ConversationContext {
  return {
    category: null,
    budget: null,
    currency: "INR",
    priorities: [],
    mustHaves: [],
    excluded: [],
    shortlist: [],
    productReferences: [],
    comparison: [],
    prefs: null,
    askedQuestions: [],
    updatedAt: new Date().toISOString(),
  };
}

/** Merge new context into existing context. Only dimensions present in
   the update are changed; everything else is preserved. Never silently
   discards earlier requirements.
*/
export function mergeContext(
  existing: ConversationContext,
  update: Partial<ConversationContext>,
): ConversationContext {
  const merged: ConversationContext = { ...existing };

  if (update.category !== undefined) merged.category = update.category;
  if (update.budget !== undefined) merged.budget = update.budget;
  if (update.currency !== undefined) merged.currency = update.currency;
  if (update.priorities !== undefined) merged.priorities = update.priorities;
  if (update.mustHaves !== undefined) merged.mustHaves = update.mustHaves;
  if (update.excluded !== undefined) merged.excluded = update.excluded;
  if (update.shortlist !== undefined) merged.shortlist = update.shortlist;
  if (update.productReferences !== undefined)
    merged.productReferences = update.productReferences;
  if (update.comparison !== undefined) merged.comparison = update.comparison;
  if (update.prefs !== undefined) merged.prefs = update.prefs;

  // Add new asked questions, deduplicating
  if (update.askedQuestions) {
    for (const q of update.askedQuestions) {
      if (!merged.askedQuestions.includes(q)) {
        merged.askedQuestions.push(q);
      }
    }
  }

  merged.updatedAt = new Date().toISOString();
  return merged;
}

/** Extract essential dimensions from a discovery result and merge into context. */
export function contextFromDiscovery(
  existing: ConversationContext,
  discovery: {
    category: string;
    budget?: string;
    requirements: string[];
    preferences: string[];
  },
  prefs?: ShoppingPrefs | null,
): ConversationContext {
  return mergeContext(existing, {
    category: discovery.category,
    budget: discovery.budget ?? existing.budget,
    mustHaves: discovery.requirements,
    priorities: discovery.preferences as Priority[],
    prefs: prefs ?? existing.prefs,
  });
}

/** Identify missing essential dimensions. */
export function getMissingEssential(ctx: ConversationContext): string[] {
  return ESSENTIAL_DIMS.filter((d) => !ctx[d as keyof ConversationContext]);
}

/** Get a clarifying question for a missing dimension, if not already asked. */
export function getClarifyingQuestion(
  ctx: ConversationContext,
  dimension: string,
): string | null {
  if (ctx.askedQuestions.includes(dimension)) return null;
  return CLARIFYING_QUESTIONS[dimension] ?? null;
}

/** Mark a question as asked. */
export function markQuestionAsked(
  ctx: ConversationContext,
  dimension: string,
): ConversationContext {
  return mergeContext(existing(ctx), { askedQuestions: [...ctx.askedQuestions, dimension] });
}

function existing(ctx: ConversationContext): ConversationContext {
  return ctx;
}

/** Resolve a product reference ("the first one", "that Samsung") to a
   product ID from the shortlist. */
export function resolveReference(
  ctx: ConversationContext,
  reference: string,
): string | undefined {
  const refLower = reference.toLowerCase();

  // Exact match against existing references
  for (const ref of ctx.productReferences) {
    if (ref.reference.toLowerCase() === refLower && ref.productId) {
      return ref.productId;
    }
  }

  // Ordinal references ("first", "second", "third")
  const ordinalMap: Record<string, number> = {
    first: 0, second: 1, third: 2, fourth: 3, fifth: 4,
  };
  const ord = ordinalMap[refLower];
  if (ord !== undefined && ctx.shortlist[ord]) {
    return ctx.shortlist[ord];
  }

  // Brand match ("the Samsung one", "that Apple phone")
  for (const ref of ctx.productReferences) {
    if (
      ref.productId &&
      ref.reference.toLowerCase().includes(refLower.replace("the ", "").trim())
    ) {
      return ref.productId;
    }
  }

  return undefined;
}

/** Add a product reference mapping. */
export function addReference(
  ctx: ConversationContext,
  reference: string,
  productId: string,
): ConversationContext {
  const existing = ctx.productReferences.find((r) => r.reference === reference);
  const updated = existing
    ? { ...existing, productId }
    : { reference, productId };

  const references = existing
    ? ctx.productReferences.map((r) =>
        r.reference === reference ? updated : r
      )
    : [...ctx.productReferences, updated];

  return mergeContext(ctx, { productReferences: references });
}

/** Check if context has enough info to make recommendations. */
export function isContextComplete(ctx: ConversationContext): boolean {
  return getMissingEssential(ctx).length === 0;
}

/** Convert context to shopping preferences for the pipeline. */
export function contextToPrefs(ctx: ConversationContext): ShoppingPrefs | null {
  if (!ctx.prefs) return null;
  return {
    ...ctx.prefs,
    budget: ctx.budget ?? ctx.prefs.budget,
  };
}
