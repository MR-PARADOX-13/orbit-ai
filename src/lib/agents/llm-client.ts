/* Server-only minimal OpenAI-compatible chat-completions client.
   No SDK dependency: single fetch call per completion, with timeout,
   bounded retries for transient failures, and coarse rate-limit handling.
   Secrets are never logged; redact() must wrap any error string. */

import type { AgentProviderConfig } from "@/lib/agents/provider-config";

export interface ChatMessageInput {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface Usage {
  promptTokens?: number;
  completionTokens?: number;
}

export interface CompletionResult {
  content: string;
  usage?: Usage;
  model: string;
}

export class LLMError extends Error {
  kind:
    | "config"
    | "timeout"
    | "rate-limit"
    | "auth"
    | "billing"
    | "provider"
    | "network"
    | "bad-response";
  status?: number;
  /** Sanitized provider response excerpt — server logs only, never sent to the client */
  providerDetail?: string;

  constructor(
    kind: LLMError["kind"],
    message: string,
    status?: number,
    providerDetail?: string,
  ) {
    super(message);
    this.kind = kind;
    this.status = status;
    this.providerDetail = providerDetail;
  }
}

/* Never log raw errors — they can embed request/auth details. */
export function redact(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.length > 240 ? `${msg.slice(0, 240)}…` : msg;
}

export const LLM_LIMITS: {
  timeoutMs: number;
  retries: number;
  attempts(): number;
} = {
  timeoutMs: Number(process.env.ORBIT_LLM_TIMEOUT_MS) || 30_000,
  retries: Number(process.env.ORBIT_LLM_RETRIES ?? 1),
  attempts() {
    return this.retries + 1;
  },
};

function classify(status: number): LLMError["kind"] {
  if (status === 429) return "rate-limit";
  if (status === 401 || status === 403) return "auth";
  if (status === 402) return "billing";
  return "provider";
}

/* Extract a sanitized, bounded excerpt from the provider's error body for server logs. */
function extractProviderDetail(raw: string): string | undefined {
  let detail: string | undefined;
  try {
    const parsed = JSON.parse(raw) as {
      error?: { message?: string; code?: string } | string;
      code?: string;
      message?: string;
    };
    const err = parsed.error;
    detail =
      typeof err === "object" && err !== null
        ? err.message ?? err.code
        : typeof err === "string"
          ? err
          : parsed.message ?? parsed.code;
  } catch {
    detail = raw;
  }
  if (typeof detail !== "string") return undefined;
  // Defense-in-depth: never let anything key-shaped survive sanitization
  const cleaned = detail.replace(/(gsk_|sk-)[A-Za-z0-9_-]+/g, "$1***").trim();
  return cleaned ? cleaned.slice(0, 300) : undefined;
}

export async function createCompletion(
  cfg: AgentProviderConfig,
  messages: ChatMessageInput[],
  opts: { maxOutputTokens?: number; temperature?: number; signal?: AbortSignal } = {},
): Promise<CompletionResult> {
  const url = `${cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const maxAttempts = LLM_LIMITS.attempts();
  let lastErr: LLMError | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0) {
      // Linear backoff: 700ms, 1400ms … short enough for chat latency budget
      await new Promise((r) => setTimeout(r, 700 * attempt));
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LLM_LIMITS.timeoutMs);
    const onOuterAbort = () => controller.abort();
    opts.signal?.addEventListener("abort", onOuterAbort);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          // Never expose the key anywhere but this header (server-side only)
          authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.model,
          messages,
          temperature: opts.temperature ?? 0.2,
          max_tokens: Math.min(opts.maxOutputTokens ?? 700, 1200),
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const kind = classify(res.status);
        let providerDetail: string | undefined;
        try {
          providerDetail = extractProviderDetail(await res.text());
        } catch {
          /* unreadable body — classification by status code still applies */
        }
        // Sanitized server-side diagnostic line: status, kind, provider's own wording. No secrets.
        console.warn(
          `[llm] provider status=${res.status} kind=${kind}${providerDetail ? ` detail=${JSON.stringify(providerDetail)}` : ""}`,
        );
        const err = new LLMError(
          kind,
          `Provider responded ${res.status}`,
          res.status,
          providerDetail,
        );
        // Bounded retry for transient kinds only
        if ((kind === "rate-limit" || kind === "provider" || kind === "network") && attempt < maxAttempts - 1) {
          lastErr = err;
          continue;
        }
        throw err;
      }

      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const content = data.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) {
        throw new LLMError("provider", "Provider returned an empty completion.");
      }
      return {
        content,
        usage: {
          promptTokens: data.usage?.prompt_tokens,
          completionTokens: data.usage?.completion_tokens,
        },
        model: cfg.model,
      };
    } catch (err) {
      if (err instanceof LLMError) {
        if (err.kind === "rate-limit" || err.kind === "provider") {
          lastErr = err;
          continue;
        }
        throw err;
      }
      if (err instanceof Error && err.name === "AbortError") {
        throw new LLMError("timeout", `Provider timed out after ${LLM_LIMITS.timeoutMs}ms.`);
      }
      // Unknown thrown value → network-level failure
      lastErr = new LLMError("network", "Network error contacting provider.");
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onOuterAbort);
    }
  }
  throw lastErr ?? new LLMError("provider", "Provider request failed.");
}
