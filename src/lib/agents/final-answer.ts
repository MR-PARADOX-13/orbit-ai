/* Final Answer Composition — turns the verified bundle into the assistant
   markdown the chat UI renders. Plain text output (not JSON). */
import { createCompletion, LLMError, type CompletionResult } from "@/lib/agents/llm-client";
import { resolveAgentConfig } from "@/lib/agents/provider-config";
import type { Bundle } from "@/lib/agents/orchestrator-flow";

const DEMO_BANNER = "_(demo build — no live product data; rankings are guidance, not market facts)_\n\n";
const WEB_BANNER = "_(web-discovered leads — snippets are search results, not verified purchase data; unverified prices read “Price not verified.”)_\n\n";

const SYSTEM = `You write the final shopping-assistant reply for ORBIT AI, a friendly shopping companion.
Inputs: an orchestrator brief, extracted requirements, price guidance and place-holders, review patterns, an audited ranking, optional webSources (real search-result URLs + snippets from one live web search), optional refinementHint (actionable guidance when search returned only category pages).
Style rules:
- Conversational, warm, compact. Markdown allowed: short paragraphs, "- " bullet lines, **bold** for key terms.
- 120-220 words. Open by directly answering, then support it.
- Represent ranking items as a short ranked list; keep each why/caution faithful to input.
- The price findings are heuristic checklists, NOT live data. Never present numbers as current market facts, and never say "verified", "in stock" or "guaranteed".
- Evidence tiers you must respect: (1) verified-lead rows (their price/source is real, state the retailer and say "retrieved <retrievedAt date>"), (2) webSources snippets are source-reported, never independently verified, (3) anything you add from general knowledge is advice — phrase it as your judgement, never as a fact about this request. Unknowns: say "no price evidence yet" rather than guessing.
- If the data contains conflicting price reports, name the disagreement ("Flipkart shows X while Sony's own listing shows Y") instead of silently picking one.
- reviewPros/reviewCons are model-derived review PATTERNS, not actual customer reviews. Never quote them as citations, never invent quotes, ratings or review counts. If reviewGuidance states that no review evidence is available, say so plainly and continue with specifications.
- webSources are unverified search leads. A price may be stated ONLY when a priceFindings row carries an actual price figure; otherwise write "Price not verified." Never invent a price, product name or URL beyond the given webSources.
- When webSources is non-empty, end the reply with a "Sources:" line followed by up to 3 "- [title](url)" bullets, verbatim from webSources.
- If refinementHint is provided, include it as a friendly tip near the end.
- End with one natural follow-up question inviting refinement (budget, primary use).
- No emoji, no headings.`;

export function fallbackMarkdown(bundle: Bundle, note?: string, refinementHint?: string): string {
  const lines: string[] = [];
  const banner = bundle.webLeads?.length ? WEB_BANNER : DEMO_BANNER;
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
  /* Actionable guidance when search returned only category/listicle pages */
  if (refinementHint) {
    lines.push("", `**Tip:** ${refinementHint}`);
  }
  if (d?.budget) lines.push("", `Anything above ${d.budget} you'd treat as over-spend?`);
  lines.push("", banner.trim());
  return lines.join("\n");
}

export async function composeFinalAnswer(
  bundle: Bundle,
  userMessage: string,
  evidenceFlags: string[],
  signal?: AbortSignal,
  refinementHint?: string,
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
    webSources: (bundle.webLeads ?? []).slice(0, 5).map((l) => ({
      title: l.title,
      url: l.url,
      vendor: l.vendor,
      price: l.price,
      snippet: l.snippet?.slice(0, 200) ?? "",
      retrievedAt: l.retrievedAt,
    })),
    shortfallNote: bundle.ranking ? undefined : "no usable ranking reached the audit; answer from guidance only",
    refinementHint,
  });

  const res = await createCompletion(cfgOrErr, [
    { role: "system", content: SYSTEM },
    { role: "user", content: input },
  ], { temperature: 0.4, maxOutputTokens: 800, signal });

  return res;
}
