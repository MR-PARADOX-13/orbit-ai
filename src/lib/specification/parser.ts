/* Parser/validator for Specification Agent output. Pure, no runtime deps. */

import type { Specification, NormalizedConstraint, UncertainRequirement } from "@/lib/specification/schema";

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function strArr(v: unknown, max = 10): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string").map((s) => s.slice(0, 200)).slice(0, max);
}

function numOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function optStr(v: unknown, max = 200): string | null {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
}

function parseConstraint(raw: unknown): NormalizedConstraint | null {
  if (!isObj(raw)) return null;
  const attribute = optStr(raw.attribute, 60);
  const original = optStr(raw.original, 300);
  if (!attribute || !original) return null;
  const operator = raw.operator === "gte" || raw.operator === "lte" || raw.operator === "eq" || raw.operator === "contains" || raw.operator === "bool"
    ? raw.operator
    : "contains";
  const value = numOrNull(raw.value);
  const stringValue = optStr(raw.stringValue, 100);
  const confidence = typeof raw.confidence === "number" ? Math.max(0, Math.min(1, raw.confidence)) : 0.5;
  const span = isObj(raw.span) && typeof raw.span.start === "number" && typeof raw.span.end === "number"
    ? { start: raw.span.start, end: raw.span.end }
    : undefined;
  return { attribute, original, operator, value: value ?? undefined, stringValue: stringValue ?? undefined, confidence, span };
}

function parseUncertain(raw: unknown): UncertainRequirement | null {
  if (!isObj(raw)) return null;
  const original = optStr(raw.original, 300);
  if (!original) return null;
  const reason = raw.reason === "ambiguous_unit" || raw.reason === "conflicting" || raw.reason === "missing_value" || raw.reason === "unknown_attribute"
    ? raw.reason
    : "missing_value";
  const suggestions = strArr(raw.suggestions, 4);
  return { original, reason, suggestions };
}

export function parseSpecification(raw: string): Specification {
  const d = JSON.parse(raw) as unknown;
  if (!isObj(d)) throw new Error("specification: not an object");

  const category = optStr(d.category, 20) ?? "other";
  const budgetInr = numOrNull(d.budgetInr);
  const currency = optStr(d.currency, 8) ?? "INR";
  const priorities = strArr(d.priorities, 6);
  const modelTokens = strArr(d.modelTokens, 4);
  const intendedUse = optStr(d.intendedUse, 60);
  const condition = d.condition === "new" || d.condition === "refurbished" || d.condition === "either" ? d.condition : null;
  const rawMessage = optStr(d.rawMessage, 4000) ?? "";

  const mustHave = Array.isArray(d.mustHave) ? d.mustHave.map(parseConstraint).filter((c): c is NormalizedConstraint => c !== null) : [];
  const preferences = Array.isArray(d.preferences) ? d.preferences.map(parseConstraint).filter((c): c is NormalizedConstraint => c !== null) : [];
  const exclusions = Array.isArray(d.exclusions) ? d.exclusions.map(parseConstraint).filter((c): c is NormalizedConstraint => c !== null) : [];
  const uncertain = Array.isArray(d.uncertain) ? d.uncertain.map(parseUncertain).filter((u): u is UncertainRequirement => u !== null) : [];

  return {
    category,
    budgetInr,
    currency,
    mustHave,
    preferences,
    exclusions,
    uncertain,
    priorities,
    modelTokens,
    intendedUse,
    condition,
    rawMessage,
  };
}