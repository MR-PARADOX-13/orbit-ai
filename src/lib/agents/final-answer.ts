/* Final Answer Composition — turns the verified bundle into the assistant
   markdown the chat UI renders. Plain text output (not JSON). */
import { createCompletion, LLMError, type CompletionResult } from "@/lib/agents/llm-client";
import { resolveAgentConfig } from "@/lib/agents/provider-config";
import type { Bundle } from "@/lib/agents/orchestrator-flow";

const BANNER = "_(demo build — no live product data; rankings are guidance, not market facts)_\n\n";

const SYSTEM = `You write the final shopping-assistant reply for ORBIT AI, a friendly shopping companion.
Inputs: an orchestrator brief, extracted requirements, price guidance and place-holders, review patterns, an audited ranking.
Style rules:
- Conversational, warm, compact. Markdown allowed: short paragraphs, "- " bullet lines, **bold** for key terms.
- 120-220 words. Open by directly answering, then support it.
- Represent ranking items as a short ranked list; keep each why/caution faithful to input.
- The price findings and review patterns are heuristic checklists, NOT live data. Never present numbers as current market facts, and never say "verified", "in stock" or "guaranteed".
- End with one natural follow-up question inviting refinement (budget, primary use).
- No emoji, no headings.`;

export function fallbackMarkdown(bundle: Bundle, note?: string): string {
  const lines: string[] = [];
  if (note) lines.push(`**${note}**`, "");
  const d = bundle.discovery;
  if (bundle.ranking?.items.length) {
    lines.push("Here's my guidance for this round:");
    for (const it of bundle.ranking.items) {
      lines.push(`- **${it.rank}. ${it.title}** — ${it.why}${it.caution ? ` *Caveat:* ${it.caution}` : ""}`);
    }
  } else if (d) {
    lines.push(
      `I looked at your **${d.category}** question${d.budget ? ` with budget ${d.budget}` : ""}.`,
      d.requirements.length ? `Stated must-haves: ${d.requirements.join("; ")}.` : "You haven't named concrete must-haves yet.",
    );
  } else {
    lines.push("Here's some general shopping guidance while full agent data is limited:");
    for (const g of bundle.price?.guidance.slice(0, 3) ?? bundle.reviews?.guidance.slice(0, 3) ?? []) {
      lines.push(`- ${g}`);
    }
  }
  if (d?.budget) lines.push("", `Anything above ${d.budget} you'd treat as over-spend?`);
  lines.push("", BANNER.trim());
  return lines.join("\n");
}

export async function composeFinalAnswer(
  bundle: Bundle,
  userMessage: string,
  evidenceFlags: string[],
  signal?: AbortSignal,
): Promise<CompletionResult> {
  const cfgOrErr = resolveAgentConfig("orchestrator");
  if ("ok" in cfgOrErr) throw new LLMError("config", cfgOrErr.message);

  const input = JSON.stringify({
    userMessage: userMessage.slice(0, 800),
    brief: bundle.plan?.brief ?? "",
    discovery: bundle.discovery,
    priceMode: bundle.price?.mode,
    priceFindings: bundle.price?.findings ?? [],
    priceGuidance: bundle.price?.guidance ?? [],
    reviewMode: bundle.reviews?.mode,
    reviewPros: bundle.reviews?.pros ?? [],
    reviewCons: bundle.reviews?.cons ?? [],
    reviewGuidance: bundle.reviews?.guidance ?? [],
    ranking: bundle.ranking,
    verifierFlags: evidenceFlags,
    shortfallNote: bundle.ranking ? undefined : "no usable ranking reached the audit; answer from guidance only",
  });

  const res = await createCompletion(cfgOrErr, [
    { role: "system", content: SYSTEM },
    { role: "user", content: input },
  ], { temperature: 0.4, maxOutputTokens: 800, signal });

  return res;
}
