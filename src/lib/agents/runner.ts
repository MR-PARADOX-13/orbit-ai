/* Agent runner: one JSON completion per agent call. Parses+validates via
   the schema parser supplied by the caller. */
import { completeJson } from "@/lib/agents/llm-shared";
import { LLMError, type Usage } from "@/lib/agents/llm-client";
import { resolveAgentConfig, type AgentName } from "@/lib/agents/provider-config";
import { recordProviderCall, recordProviderFailure, recordProviderSuccess } from "@/lib/agents/provider-usage";
import type { AgentRunMeta } from "@/lib/agents/schemas";

export async function runAgent<T>(
  agent: AgentName,
  parse: (raw: string) => T,
  system: string,
  user: string,
  signal?: AbortSignal,
): Promise<{ data: T; run: AgentRunMeta }> {
  const cfgOrErr = resolveAgentConfig(agent);
  if ("ok" in cfgOrErr) {
    console.info(`[agent-skip] ${agent}: ${cfgOrErr.message}`);
    recordProviderFailure(agent, "config");
    throw new LLMError("config", cfgOrErr.message);
  }
  recordProviderCall(agent);
  try {
    const res = await completeJson(
      cfgOrErr,
      [
        { role: "system", content: system + "\n\nRespond ONLY with a single JSON object. No fences or prose." },
        { role: "user", content: user },
      ],
      parse as (raw: string) => unknown,
      { signal },
    );
    recordProviderSuccess(agent);
    return {
      data: res.data as T,
      run: { agent, model: res.model, usage: res.usage },
    };
  } catch (err) {
    const kind = err instanceof LLMError ? err.kind : "provider";
    recordProviderFailure(agent, kind);
    throw err;
  }
}

export type { Usage };
