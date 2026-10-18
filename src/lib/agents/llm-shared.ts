/* Shared LLM behavior: mode 0 = strict system prompt, mode 1 = json_object
   when supported + auto-repair pass. Output errors surfaced to orchestrator. */

import {
  createCompletion,
  LLMError,
  redact,
  type ChatMessageInput,
  type CompletionResult,
  type Usage,
} from "@/lib/agents/llm-client";
import type { AgentProviderConfig } from "@/lib/agents/provider-config";

const JSON_ONLY = "Respond with ONLY a single JSON object. No markdown fences, no prose.";

export class AgentOutputError extends LLMError {
  constructor(agent: string, cause: string) {
    super("bad-response", `${agent} returned invalid JSON: ${cause}`);
  }
}

function extractJson(text: string): string {
  let t = text.trim();
  if (t.startsWith("```")) {
    const match = t.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (match?.[1]) t = match[1].trim();
  }
  // First { … last }
  const s = t.indexOf("{");
  const e = t.lastIndexOf("}");
  return s !== -1 && e > s ? t.slice(s, e + 1) : t;
}

export async function completeJson(
  cfg: AgentProviderConfig,
  messages: ChatMessageInput[],
  parse: (raw: string) => unknown,
  opts: { maxOutputTokens?: number; signal?: AbortSignal } = {},
): Promise<{ data: unknown; usage?: Usage; model: string }> {
  const messagesWithFormat: ChatMessageInput[] = [
    ...messages,
    { role: "assistant", content: JSON_ONLY },
  ];

  const run = (msgs: ChatMessageInput[]) =>
    createCompletion(cfg, msgs, {
      temperature: 0.2,
      maxOutputTokens: Math.max(opts.maxOutputTokens ?? 700, 1000),
      signal: opts.signal,
    });

  let result: CompletionResult;
  try {
    result = await run(messagesWithFormat);
  } catch (err) {
    throw err;
  }

  const first = extractJson(result.content);
  try {
    return { data: parse(first), usage: result.usage, model: result.model };
  } catch {
    // One bounded repair pass
    const repair = await run([
      ...messages,
      {
        role: "user",
        content: `Your previous reply was not valid JSON for the required schema. Previous output (truncated):\n${result.content.slice(0, 400)}\n\nReturn ONLY corrected compact JSON now.`,
      },
      { role: "assistant", content: JSON_ONLY },
    ]);
    const second = extractJson(repair.content);
    try {
      return { data: parse(second), usage: repair.usage, model: repair.model };
    } catch (err2) {
      throw new AgentOutputError(cfg.agent, redact(err2));
    }
  }
}
