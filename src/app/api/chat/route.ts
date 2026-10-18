import { NextResponse } from "next/server";
import { getProviderStatus } from "@/lib/agents/provider-config";
import { runPipeline, userFacingError } from "@/lib/agents/pipeline";
import { LLMError } from "@/lib/agents/llm-client";
import type { LLMHistoryItem } from "@/lib/agents/orchestrator-types";


interface ChatRequest {
  message?: unknown;
  history?: unknown;
}

function validHistory(h: unknown): LLMHistoryItem[] {
  if (!Array.isArray(h)) return [];
  return h
    .filter(
      (it): it is { role: "user" | "assistant"; content: string } =>
        typeof it === "object" &&
        it !== null &&
        ((it as { role?: unknown }).role === "user" ||
          (it as { role?: unknown }).role === "assistant") &&
        typeof (it as { content?: unknown }).content === "string" &&
        String((it as { content?: unknown }).content).length > 0,
    )
    .slice(0, 8)
    .map((it) => ({ role: it.role, content: String(it.content).slice(0, 2000) }));
}

export async function POST(req: Request) {
  let body: ChatRequest;
  try {
    body = (await req.json()) as ChatRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > 4000) {
    return NextResponse.json({ error: "Message must be 1–4000 characters." }, { status: 400 });
  }
  const history = validHistory(body.history);

  // Missing-key case: clear configuration error, no crash
  const status = getProviderStatus();
  if (!status.diagnostics.ok) {
    return NextResponse.json({ error: status.diagnostics.message }, { status: 503 });
  }

  try {
    const out = await runPipeline({ message, history });
    return NextResponse.json({
      reply: {
        text: out.answer,
        card: out.card,
      },
      degraded: out.status === "degraded" ? out.degradeReason : undefined,
      // Usage metadata only — never secrets, never internal errors
      usage: out.runs.map((r) => ({ agent: r.agent, model: r.model, tokens: r.usage?.completionTokens })),
    });
  } catch (err) {
    const kind: LLMError["kind"] = err instanceof LLMError ? err.kind : "provider";
    const code = kind === "timeout" ? 504 : kind === "rate-limit" ? 429 : 502;
    return NextResponse.json(
      { error: userFacingError(err instanceof LLMError ? err : new LLMError(kind, "Provider failure")) },
      { status: code },
    );
  }
}
