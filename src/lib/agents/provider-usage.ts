/* Provider usage & failure tracking.
   In-memory store, reset on process restart. Records only call counts,
   success/failure counts and the last secret-free error kind — never API keys,
   user data, or request content. Safe to expose in diagnostics. */

export interface ProviderUsageRecord {
  calls: number;
  successes: number;
  failures: number;
  lastErrorKind?: string;
  lastErrorAt?: string;
}

type ProviderStats = Record<string, ProviderUsageRecord>;

const store: ProviderStats = {};

function ensure(agent: string): ProviderUsageRecord {
  return (store[agent] ??= { calls: 0, successes: 0, failures: 0 });
}

export function recordProviderCall(agent: string): void {
  ensure(agent).calls++;
}

export function recordProviderSuccess(agent: string): void {
  ensure(agent).successes++;
}

export function recordProviderFailure(agent: string, kind: string): void {
  const r = ensure(agent);
  r.failures++;
  r.lastErrorKind = kind;
  r.lastErrorAt = new Date().toISOString();
}

export function getProviderUsage(): ProviderStats {
  return JSON.parse(JSON.stringify(store));
}

export function resetProviderUsage(): void {
  Object.keys(store).forEach((key) => delete store[key]);
}
