/* Specification Agent — normalizes user shopping requests into structured
   requirements without inventing facts. Pure functions + optional LLM for
   ambiguous cases. Feeds Discovery and Ranking with explicit attributes. */

import { runAgent } from "@/lib/agents/runner";
import { parseSpecification } from "@/lib/specification/parser";
import type { Specification, NormalizedConstraint, UncertainRequirement } from "@/lib/specification/schema";
import {
  extractBudgetInr,
  extractCurrency,
  extractCondition,
  extractIntendedUse,
  classifyCategory,
  extractModelTokens,
  extractPriorities,
  extractExclusions,
  ATTRIBUTE_MAP,
  type AttributePattern,
} from "@/lib/specification/schema";

const SYSTEM = `You are a shopping specification extractor. Your job is to extract ONLY what the user explicitly stated — never invent, assume, or guess.

Input: user message + recent conversation context.
Output: JSON with these fields:
{
  "category": "laptop|smartphone|headphones|gadgets|other",
  "budgetInr": number|null,
  "currency": "INR",
  "mustHave": [{"attribute":"ram","original":"16 GB RAM","operator":"gte","value":16,"confidence":0.95}],
  "preferences": [{"attribute":"weight","original":"lightweight","operator":"lte","value":1.5,"confidence":0.8}],
  "exclusions": [{"attribute":"gpu","original":"without dedicated GPU","operator":"bool","stringValue":"integrated","confidence":0.9}],
  "uncertain": [{"original":"good battery","reason":"missing_value","suggestions":["8+ hours","10+ hours","all-day"]}],
  "priorities": ["battery", "weight"],
  "modelTokens": ["wh1000xm5"],
  "intendedUse": "coding",
  "condition": "new",
  "rawMessage": "..."
}

Rules:
- attribute MUST be from ATTRIBUTE_MAP for the category (see patterns).
- operator: "gte" for minimums ("at least 16 GB"), "lte" for maximums ("under 2kg"), "eq" for exact ("i7"), "contains" for keywords ("OLED"), "bool" for yes/no ("ANC").
- value: numeric for gte/lte/eq; stringValue for categorical/boolean.
- confidence: 0.9–1.0 for explicit ("16 GB RAM"), 0.7–0.8 for implied ("for coding" → needs RAM), 0.5–0.6 for vague ("good performance").
- uncertain: flag anything ambiguous ("fast", "good", "decent", "premium", "high-end") with reason and suggestions.
- NEVER add constraints not in the user's words.
- If category unclear, use "other" and flag uncertain.`;

function findAttribute(category: string, phrase: string): { attribute: string; pattern: AttributePattern } | null {
  const map = ATTRIBUTE_MAP[category] ?? ATTRIBUTE_MAP.gadgets;
  const lower = phrase.toLowerCase();
  for (const [attr, pattern] of Object.entries(map)) {
    for (const p of pattern.patterns) {
      if (lower.includes(p.toLowerCase())) {
        return { attribute: attr, pattern };
      }
    }
    if (pattern.aliases) {
      for (const alias of pattern.aliases) {
        if (lower.includes(alias.toLowerCase())) {
          return { attribute: attr, pattern };
        }
      }
    }
  }
  return null;
}

function extractNumericValue(text: string, unit: string | null): number | null {
  if (!unit) return null;
  const regex = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${unit}`, "i");
  const m = text.match(regex);
  if (m) return Number(m[1]);
  // Try to find any number near the unit word
  const nearRegex = new RegExp(`(\\d+(?:\\.\\d+)?).{0,10}${unit}|${unit}.{0,10}(\\d+(?:\\.\\d+)?)`, "i");
  const m2 = text.match(nearRegex);
  if (m2) return Number(m2[1] ?? m2[2]);
  return null;
}

function extractCategoricalValue(text: string, pattern: AttributePattern): string | null {
  const lower = text.toLowerCase();
  for (const p of pattern.patterns) {
    if (lower.includes(p.toLowerCase())) return p;
  }
  if (pattern.aliases) {
    for (const alias of pattern.aliases) {
      if (lower.includes(alias.toLowerCase())) return alias;
    }
  }
  return null;
}

function detectOperator(text: string, pattern: AttributePattern): "gte" | "lte" | "eq" | "contains" | "bool" {
  const lower = text.toLowerCase();
  if (pattern.type === "boolean") return "bool";
  if (/\b(at least|minimum|min|>=|greater than or equal)\b/i.test(lower)) return "gte";
  if (/\b(at most|maximum|max|<=|less than or equal|under|below|upto|up to)\b/i.test(lower)) return "lte";
  if (/\b(exactly|equal to|==|is)\b/i.test(lower)) return "eq";
  return "contains";
}

function assessConfidence(text: string, isExplicit: boolean): number {
  const lower = text.toLowerCase();
  if (/\d/.test(text) && (/\b(gb|tb|inch|hz|mah|w|kg|mp|mm)\b/i.test(text) || /\d{2,}/.test(text))) return 0.95;
  if (isExplicit) return 0.9;
  if (/\b(for|need|want|require|must|looking for)\b/i.test(lower)) return 0.8;
  if (/\b(prefer|like|would like|nice to have)\b/i.test(lower)) return 0.7;
  return 0.5;
}

function isUncertain(text: string): { reason: UncertainRequirement["reason"]; suggestions: string[] } | null {
  const lower = text.toLowerCase();
  const vagueWords = ["good", "great", "best", "excellent", "amazing", "top", "premium", "high-end", "high end", "decent", "nice", "solid", "reliable", "fast", "quick", "speedy", "powerful", "strong", "latest", "modern", "newest", "future-proof", "future proof", "value", "budget-friendly", "budget friendly", "affordable", "cheap", "inexpensive"];
  for (const v of vagueWords) {
    if (lower.includes(v)) {
      return {
        reason: "missing_value",
        suggestions: [`specific ${v} requirement`],
      };
    }
  }
  if (/\b(better|worse|more|less)\b/i.test(lower) && !/\d/.test(text)) {
    return {
      reason: "missing_value",
      suggestions: ["specific comparison target"],
    };
  }
  return null;
}

function extractConstraints(
  clauses: string[],
  category: string,
  isMustHave: boolean,
): { constraints: NormalizedConstraint[]; uncertain: UncertainRequirement[] } {
  const constraints: NormalizedConstraint[] = [];
  const uncertain: UncertainRequirement[] = [];

  for (const clause of clauses) {
    const attrMatch = findAttribute(category, clause);
    if (!attrMatch) {
      const unc = isUncertain(clause);
      if (unc) {
        uncertain.push({ original: clause, ...unc });
      }
      continue;
    }

    const { attribute, pattern } = attrMatch;
    const operator = detectOperator(clause, pattern);
    let value: number | undefined;
    let stringValue: string | undefined;

    if (pattern.type === "numeric") {
      value = extractNumericValue(clause, pattern.unit) ?? undefined;
      if (value === undefined) {
        // For preferences, allow qualitative mentions without numeric values
        if (!isMustHave) {
          constraints.push({
            attribute,
            original: clause,
            operator: "contains",
            confidence: assessConfidence(clause, false),
          });
          continue;
        }
        uncertain.push({
          original: clause,
          reason: "missing_value",
          suggestions: [`specify ${attribute} in ${pattern.unit}`],
        });
        continue;
      }
    } else if (pattern.type === "categorical") {
      stringValue = extractCategoricalValue(clause, pattern) ?? undefined;
    } else if (pattern.type === "boolean") {
      const lower = clause.toLowerCase();
      const negated = /\b(not|without|no|non|disable[ds]?|lack)\b/i.test(lower);
      stringValue = negated ? "false" : "true";
    }

    const confidence = assessConfidence(clause, isMustHave);
    constraints.push({
      attribute,
      original: clause,
      operator,
      value,
      stringValue,
      confidence,
    });
  }

  return { constraints, uncertain };
}

export function buildSpecification(message: string, context: string = ""): Specification {
  const fullText = `${context} ${message}`.trim();
  const category = classifyCategory(fullText);
  const budgetInr = extractBudgetInr(fullText);
  const currency = extractCurrency(fullText);
  const condition = extractCondition(fullText);
  const intendedUse = extractIntendedUse(fullText);
  const modelTokens = extractModelTokens(fullText);
  const priorities = extractPriorities(fullText);
  const exclusionsList = extractExclusions(fullText);

  // Convert exclusions to NormalizedConstraint
  const exclusions: NormalizedConstraint[] = exclusionsList.map((ex) => {
    const attrMatch = findAttribute(category, ex);
    return {
      attribute: attrMatch?.attribute ?? ex,
      original: ex,
      operator: "bool" as const,
      stringValue: "false",
      confidence: 0.9,
    };
  });

  // Extract must-have and preferences from the message
  // Must-have: explicit requirements ("need", "must have", "require", "looking for")
  // Preferences: softer ("prefer", "like", "would like", "nice to have")
  const mustHaveClauses = fullText
    .split(/\b(?:need|must have|require|looking for|want)\b/i)
    .slice(1)
    .flatMap((s) => s.split(/[,;]| and /))
    .map((c) => c.trim())
    .filter((c) => c.length > 2);

  const prefClauses = fullText
    .split(/\b(prefer|like|would like|nice to have)\b/i)
    .slice(1)
    .flatMap((s) => s.split(/[,;]| and /))
    .map((c) => c.trim())
    .filter((c) => c.length > 2);

  // Also extract constraints from the full message (for explicit specs like "16 GB RAM")
  // These are treated as must-have if they have explicit numeric values
  const fullClauses = fullText
    .split(/[,;]| and /)
    .map((c) => c.trim())
    .filter((c) => c.length > 2);

  const { constraints: mustHave, uncertain: uncertainMust } = extractConstraints(
    mustHaveClauses,
    category,
    true,
  );
  const { constraints: preferences, uncertain: uncertainPref } = extractConstraints(
    prefClauses,
    category,
    false,
  );
  // Extract explicit specs from full message as must-have (high confidence due to numeric values)
  const { constraints: fullSpecs, uncertain: uncertainFull } = extractConstraints(
    fullClauses,
    category,
    true,
  );

  // Add implied constraints from intended use
  const implied: NormalizedConstraint[] = [];
  if (intendedUse === "coding" || intendedUse === "programming" || intendedUse === "development") {
    implied.push(
      { attribute: "ram", original: "coding → 16 GB RAM", operator: "gte", value: 16, confidence: 0.75 },
      { attribute: "cpu", original: "coding → modern CPU", operator: "contains", stringValue: "i5|i7|m2|m3|ryzen 5|ryzen 7", confidence: 0.7 },
    );
  }
  if (intendedUse === "gaming") {
    implied.push(
      { attribute: "gpu", original: "gaming → dedicated GPU", operator: "bool", stringValue: "true", confidence: 0.85 },
      { attribute: "refreshRate", original: "gaming → high refresh", operator: "gte", value: 120, confidence: 0.7 },
    );
  }
  if (intendedUse === "video editing" || intendedUse === "video edit" || intendedUse === "rendering" || intendedUse === "3d") {
    implied.push(
      { attribute: "ram", original: "video/3D → 32 GB RAM", operator: "gte", value: 32, confidence: 0.8 },
      { attribute: "gpu", original: "video/3D → dedicated GPU", operator: "bool", stringValue: "true", confidence: 0.9 },
      { attribute: "storage", original: "video/3D → 1 TB storage", operator: "gte", value: 1000, confidence: 0.75 },
    );
  }
  if (intendedUse === "travel" || intendedUse === "portable" || intendedUse === "commute") {
    implied.push(
      { attribute: "weight", original: "travel → lightweight", operator: "lte", value: 1.5, confidence: 0.8 },
      { attribute: "batteryLife", original: "travel → long battery", operator: "gte", value: 8, confidence: 0.75 },
    );
  }

  // Merge constraints: fullSpecs (explicit numeric) take precedence, then mustHave, then implied
  // Deduplicate by attribute, keeping highest confidence
  const allConstraints = [...fullSpecs, ...mustHave, ...implied];
  const byAttr = new Map<string, NormalizedConstraint>();
  for (const c of allConstraints) {
    const existing = byAttr.get(c.attribute);
    if (!existing || c.confidence > existing.confidence) {
      byAttr.set(c.attribute, c);
    }
  }
  const mergedMustHave = Array.from(byAttr.values());

  return {
    category,
    budgetInr,
    currency,
    mustHave: mergedMustHave,
    preferences,
    exclusions,
    uncertain: [...uncertainMust, ...uncertainPref, ...uncertainFull],
    priorities,
    modelTokens,
    intendedUse,
    condition,
    rawMessage: message,
  };
}

export async function runSpecificationAgent(
  message: string,
  history: { role: "user" | "assistant"; content: string }[],
  signal?: AbortSignal,
): Promise<{ data: Specification; run: import("@/lib/agents/schemas").AgentRunMeta }> {
  const recent = history.map((h) => `${h.role}: ${h.content}`).join(" | ");
  return runAgent("specification", parseSpecification, SYSTEM, JSON.stringify({ message, recentContext: recent }), signal);
}

export function fallbackSpecification(message: string, history: { role: "user" | "assistant"; content: string }[] = []): Specification {
  const recent = history.map((h) => `${h.role}: ${h.content}`).join(" | ");
  return buildSpecification(message, recent);
}