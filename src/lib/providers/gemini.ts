/* Gemini discovery provider with Google Search grounding.
   Optional provider — only active when GEMINI_API_KEY is set.
   Never replaces Tavily or the curated catalogue.
   API key is server-only; never exposed to client or logs.
*/

import { GoogleGenAI } from "@google/genai";
import type { ProductListing } from "@/lib/agents/product-source";
import {
  DiscoveryProvider,
  DiscoveryResult,
  ProductQuery,
  SourceReference,
  GroundingInfo,
  emptyResult,
} from "@/lib/providers";
import { priceFromSnippet, UNVERIFIED_PRICE } from "@/lib/agents/product-source";
import { sanitizeTitle, sanitizeUrl } from "@/lib/security/sanitize";

/** Environment-gated Gemini provider. */
export class GeminiProvider implements DiscoveryProvider {
  readonly kind: "none" | "gemini";
  readonly reason?: string;
  private client: InstanceType<typeof GoogleGenAI> | null;
  private model: string;

  constructor(env: Record<string, string | undefined> = process.env) {
    // Google AI Studio keys are commonly exported as GOOGLE_API_KEY.
    const key = env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY ?? env.GOOGLE_GENAI_API_KEY;
    const model = (env.GEMINI_MODEL ?? "gemini-2.5-flash").trim() || "gemini-2.5-flash";
    this.model = model;
    this.client = null;

    if (!key || key.length === 0) {
      this.kind = "none";
      this.reason = "GEMINI_API_KEY (or GOOGLE_API_KEY) is not set — Gemini discovery disabled";
      return;
    }
    try {
      // Google Search grounding is only exposed on v1beta (the SDK default is v1).
      this.client = new GoogleGenAI({ apiKey: key, apiVersion: "v1beta" });
      this.kind = "gemini";
    } catch {
      this.kind = "none";
      this.reason = "Gemini SDK initialization failed — discovery disabled";
      this.client = null;
    }
  }

  async search(query: ProductQuery): Promise<DiscoveryResult> {
    if (this.kind !== "gemini" || !this.client) {
      return emptyResult("none", this.reason ?? "Gemini provider unavailable");
    }

    const prompt = this.buildPrompt(query);

    try {
      // Free-tier capacity spikes return 503/429; one short retry absorbs them.
      let response;
      try {
        response = await this.generate(prompt);
      } catch (err) {
        if (!this.transient(err)) throw err;
        await new Promise((r) => setTimeout(r, 1000));
        response = await this.generate(prompt);
      }

      return this.parseResponse(response);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/quota|rate.?limit|429/i.test(message)) {
        return emptyResult("none", "Gemini rate limited — retry later");
      }
      if (/401|403|auth|api.?key/i.test(message)) {
        return emptyResult("none", "Gemini authentication failed — check GEMINI_API_KEY");
      }
      if (/timeout|deadline|network|fetch/i.test(message)) {
        return emptyResult("none", "Gemini request timed out or network error");
      }
      return emptyResult("none", `Gemini provider error: ${message.slice(0, 200)}`);
    }
  }

  private generate(prompt: string) {
    if (!this.client) throw new Error("Gemini client unavailable");
    return this.client.models.generateContent({
      model: this.model,
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        temperature: 0.3,
        maxOutputTokens: 2048,
      },
    });
  }

  private transient(err: unknown): boolean {
    const message = err instanceof Error ? err.message : String(err);
    return /503|UNAVAILABLE|429|rate.?limit|high demand|fetch failed|network|timeout/i.test(message);
  }

  private buildPrompt(query: ProductQuery): string {
    const parts = [
      `Research products matching: "${query.q}".`,
      query.budget ? `Budget: ${query.budget}.` : "",
      "India market context. Focus on genuine products, official manufacturer pages, retailer listings, and independent reviews.",
      "",
      "Return product candidates found via Google Search grounding. For each product,",
      "use one line in this exact format:",
      "**Brand Model** — ₹price — [Buy](direct product-page URL)",
      "Use only a price explicitly stated by a source; omit the price if none is stated.",
      "The link must be a direct retailer/manufacturer product page, not a category or review page.",
      "",
      "Ground every claim in search results. Cite sources by name.",
    ].filter(Boolean).join("\n");

    return parts;
  }

  private parseResponse(
    response: { text?: string; candidates?: Array<{ groundingMetadata?: unknown }> },
  ): DiscoveryResult {
    const text = response.text ?? "";
    const candidates = response.candidates ?? [];

    const grounding = this.extractGrounding(candidates);
    const products = this.extractProducts(text, grounding.sources);

    return {
      products,
      grounding: {
        ...grounding,
        retrievedAt: new Date().toISOString(),
      },
    };
  }

  private extractGrounding(candidates: Array<{ groundingMetadata?: unknown }>): GroundingInfo & {
    sources: SourceReference[];
  } {
    const sources: SourceReference[] = [];
    const searchQueries: string[] = [];

    for (const candidate of candidates) {
      const meta = candidate.groundingMetadata as
        | {
            groundingChunks?: Array<{
              web?: { uri?: string; title?: string } | null;
            } | null>;
            webSearchQueries?: string[];
          }
        | undefined;

      if (!meta) continue;

      const chunks = meta.groundingChunks ?? [];
      for (const chunk of chunks) {
        if (!chunk?.web) continue;
        const url = chunk.web.uri;
        const title = chunk.web.title;
        if (url) {
          const cleanUrl = sanitizeUrl(url);
          if (cleanUrl && !sources.some((s) => s.url === cleanUrl)) {
            sources.push({
              title: sanitizeTitle(title ?? "") || new URL(cleanUrl).hostname,
              url: cleanUrl,
            });
          }
        }
      }

      const queries = meta.webSearchQueries ?? [];
      for (const q of queries) {
        if (q && !searchQueries.includes(q)) searchQueries.push(q);
      }
    }

    return {
      provider: "gemini",
      searchQueries,
      sources,
      retrievedAt: new Date().toISOString(),
    } as GroundingInfo & { sources: SourceReference[] };
  }

  private extractProducts(
    text: string,
    sources: SourceReference[],
  ): ProductListing[] {
    const products: ProductListing[] = [];
    const seenTitles = new Set<string>();

    const lines = text.split(/\n+/);

    // Preferred path: markdown product links in the answer give real product
    // URLs. Track the nearest bold product name and price for link-only lines
    // (e.g. "Croma: [url](url)").
    let currentName = "";
    let currentPrice = "";
    const seenUrls = new Set<string>();
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const bold = trimmed.match(/\*\*([^*]{3,120})\*\*/);
      const linePrice = priceFromSnippet(trimmed);
      if (bold) {
        const name = bold[1].replace(/^\d+[.)]\s*/, "").replace(/[—-]+\s*$/, "").trim();
        if (name && !/^https?:\/\//i.test(name)) currentName = name;
        if (linePrice !== UNVERIFIED_PRICE) currentPrice = linePrice;
      } else if (linePrice !== UNVERIFIED_PRICE) {
        currentPrice = linePrice;
      }
      for (const m of trimmed.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)) {
        const url = sanitizeUrl(m[2] ?? "");
        if (!url || seenUrls.has(url)) continue;
        const linkText = sanitizeTitle(m[1] ?? "");
        const title = currentName || (/^https?:\/\//i.test(linkText) ? "" : linkText);
        if (!title || title.length < 3) continue;
        seenUrls.add(url);
        products.push({
          title: sanitizeTitle(title),
          price: currentPrice || UNVERIFIED_PRICE,
          vendor: new URL(url).hostname.replace(/^www\./, ""),
          isLive: true,
          url,
          snippet: sanitizeTitle(trimmed.slice(0, 400)),
          retrievedAt: new Date().toISOString(),
          imageUrl: undefined,
        });
      }
    }
    if (products.length) return products.slice(0, 8);

    // Fallback: line-anchored candidates when the answer has no markdown links.
    let sourceIndex = 0;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      // Look for price patterns in the line
      const price = priceFromSnippet(trimmed);

      // Only create a product if the line looks product-like (has brand/model signals)
      // or is anchored to a grounding source.
      const source = sources[sourceIndex % sources.length];
      const titleCandidate = this.extractTitleCandidate(trimmed);

      if (!titleCandidate) continue;
      if (seenTitles.has(titleCandidate)) continue;

      seenTitles.add(titleCandidate);

      products.push({
        title: sanitizeTitle(titleCandidate),
        price,
        vendor: source ? new URL(source.url).hostname.replace(/^www\./, "") : "",
        isLive: true,
        url: source?.url,
        snippet: sanitizeTitle(trimmed.slice(0, 400)),
        retrievedAt: new Date().toISOString(),
        imageUrl: undefined,
      });

      sourceIndex++;
    }

    // Cap results to prevent bloat
    return products.slice(0, 8);
  }

  private extractTitleCandidate(line: string): string | null {
    // Skip very short lines, questions, and meta text
    if (line.length < 10 || line.length > 500) return null;
    if (/^\s*(?:research|researching|here|the following|based on|according to)/i.test(line)) return null;

    // Take the first meaningful sentence or clause as the title candidate
    const match = line.match(/^([^:.\n]{5,120})/);
    if (!match) return null;

    const candidate = match[1].trim();
    if (candidate.length < 5) return null;

    return candidate;
  }
}

/** Factory: resolve Gemini provider from env. */
export function getGeminiProvider(
  env: Record<string, string | undefined> = process.env,
): GeminiProvider {
  return new GeminiProvider(env);
}
