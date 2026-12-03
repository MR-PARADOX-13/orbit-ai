import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createCompletion, LLMError, redact, LLM_LIMITS } from "@/lib/agents/llm-client";
import { userFacingError } from "@/lib/agents/pipeline";
import type { AgentProviderConfig } from "@/lib/agents/provider-config";

const cfg: AgentProviderConfig = {
  agent: "price",
  provider: "openai-compatible",
  model: "test-model",
  baseUrl: "https://fake-provider.test/v1",
  apiKey: "sk-test-never-a-real-key",
};

function okResponse(content = "ok") {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 3, completion_tokens: 4 },
    }),
    { status: 200 },
  );
}

beforeEach(() => {
  vi.unstubAllGlobals();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("createCompletion — provider failure classes", () => {
  it("maps 401 to auth and surfaces the sanitized upstream detail", async () => {
    const calls: Request[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        calls.push(init ? new Request(url, init) : new Request(url));
        return new Response(JSON.stringify({ error: { message: "Invalid API Key" } }), { status: 401 });
      }),
    );
    const err = await createCompletion(cfg, [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(err).toBeInstanceOf(LLMError);
    expect(err.kind).toBe("auth");
    expect(err.status).toBe(401);
    expect(err.providerDetail).toBe("Invalid API Key");
    expect(calls).toHaveLength(1); // auth errors are never retried
    // the key is only in the Authorization header, never in logs
    expect(calls[0].headers.get("authorization")).toBe(`Bearer ${cfg.apiKey}`);
  });

  it("maps 403 to auth, 402 to billing — no retry", async () => {
    let calls = 0;
    for (const [status, kind] of [[403, "auth"], [402, "billing"]] as const) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          calls++;
          return new Response("{}", { status });
        }),
      );
      const err = await createCompletion(cfg, [{ role: "user", content: "hi" }]).catch((e) => e);
      expect(err.kind, `status ${status}`).toBe(kind);
    }
    expect(calls).toBe(2); // one attempt each — no retries for auth/billing
  });

  it("retries 429 then maps to rate-limit (bounded by ORBIT_LLM_RETRIES)", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls++;
        return new Response(JSON.stringify({ error: { message: "Rate limit reached" } }), { status: 429 });
      }),
    );
    const err = await createCompletion(cfg, [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(err.kind).toBe("rate-limit");
    expect(err.status).toBe(429);
    expect(calls).toBe(LLM_LIMITS.attempts());
  });

  it("retries 5xx then maps to provider", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls++;
        return new Response("upstream exploded", { status: 500 });
      }),
    );
    const err = await createCompletion(cfg, [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(err.kind).toBe("provider");
    expect(calls).toBe(LLM_LIMITS.attempts());
    expect(err.providerDetail).toBe("upstream exploded");
  });

  it("classifies aborted fetches as timeout and includes the deadline", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        const e = new Error("The operation was aborted");
        e.name = "AbortError";
        return Promise.reject(e);
      }),
    );
    const err = await createCompletion(cfg, [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(err.kind).toBe("timeout");
    expect(err.message).toContain(String(LLM_LIMITS.timeoutMs));
  });

  it("returns choices content on success", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => okResponse("hello")));
    const res = await createCompletion(cfg, [{ role: "user", content: "hi" }]);
    expect(res.content).toBe("hello");
    expect(res.model).toBe("test-model");
  });

  it("treats empty content as a provider error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => okResponse("   ")));
    const err = await createCompletion(cfg, [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(err.kind).toBe("provider");
  });
});

describe("userFacingError — accurate, secret-free categories", () => {
  it("does not conflate auth with quota", () => {
    const auth = userFacingError(new LLMError("auth", "Provider responded 401", 401, "Invalid API Key"));
    const billing = userFacingError(new LLMError("billing", "Provider responded 402", 402));
    expect(auth).toMatch(/rejected the configured API key/i);
    expect(billing).toMatch(/billing or quota/i);
    for (const msg of [auth, billing]) {
      expect(msg).not.toMatch(/sk-test|apiKey|gsk_/i);
    }
  });
});

describe("redact", () => {
  it("truncates long messages without raising", () => {
    expect(redact("x".repeat(1000)).length).toBeLessThanOrEqual(241);
    expect(redact(new Error("boom"))).toContain("boom");
  });
});
