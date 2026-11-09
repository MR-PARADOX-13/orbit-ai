import { describe, it, expect, beforeEach } from "vitest";
import {
  getProviderUsage,
  recordProviderCall,
  recordProviderFailure,
  recordProviderSuccess,
  resetProviderUsage,
} from "@/lib/agents/provider-usage";

describe("provider usage tracking (secret-free)", () => {
  beforeEach(() => {
    resetProviderUsage();
  });

  it("records calls, successes and failures per agent", () => {
    recordProviderCall("price");
    recordProviderSuccess("price");
    recordProviderCall("price");
    recordProviderFailure("price", "rate-limit");
    recordProviderCall("ranking");
    recordProviderSuccess("ranking");

    const usage = getProviderUsage();
    expect(usage.price.calls).toBe(2);
    expect(usage.price.successes).toBe(1);
    expect(usage.price.failures).toBe(1);
    expect(usage.price.lastErrorKind).toBe("rate-limit");
    expect(typeof usage.price.lastErrorAt).toBe("string");
    expect(usage.ranking.calls).toBe(1);
    expect(usage.ranking.successes).toBe(1);
  });

  it("resets cleanly between tests", () => {
    recordProviderCall("price");
    resetProviderUsage();
    expect(getProviderUsage()).toEqual({});
  });
});
