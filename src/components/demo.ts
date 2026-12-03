import type { ChatCard } from "@/lib/api-schema";
import type { Product } from "@/lib/products/schema";

/* Demo cards are the same validated ChatCard the API returns — with isLive:false. */
export type DemoCard = ChatCard;

/** Raw retrieval source shown in a product's evidence panel. */
export interface SourceRef {
  title: string;
  url: string;
  snippet?: string;
  retrievedAt?: string;
  price?: string;
}

export interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
  card?: DemoCard;
  /** Ranked web-discovered products (leads), from the validated product schema. */
  products?: Product[];
  /** Retrieval sources behind the products (per-product evidence). */
  sources?: SourceRef[];
  /** Honest note when the web search found pages but no individual products. */
  productsNote?: string;
  /** True when this message is an error and can be retried. */
  failed?: boolean;
  /** Actionable refinement hint when search returned only category/listicle pages. */
  refinementHint?: string | null;
}

const LAPTOP_CARD: DemoCard = {
  badge: "Demo visual",
  title: "Demo Laptop Placeholder",
  price: "80,000",
  blurb: "Placeholder card content. Specs shown here are illustrative layout data, not verified product facts.",
  specs: ["16 GB RAM (sample)", '14" display (sample)', "1.2 kg (sample)"],
  alternates: [],
  isLive: false,
};

const HEADPHONE_CARD: DemoCard = {
  badge: "Demo visual",
  title: "Demo Headphones Placeholder",
  price: "5,000",
  blurb: "Placeholder card content. Price and battery figures are sample layout data, not verified product facts.",
  specs: ["35 h battery (sample)", "ANC (sample)", "USB-C (sample)"],
  alternates: [],
  isLive: false,
};

const GADGET_CARD: DemoCard = {
  badge: "Demo visual",
  title: "Demo Value Pick Placeholder",
  price: "3,999",
  blurb: "Placeholder card content. This row only demonstrates how a value pick would render in the real build.",
  specs: ["Must-haves (sample)", "Nice-to-haves (sample)", "Warranty (sample)"],
  alternates: [],
  isLive: false,
};

/* Local mock "assistant". Isolated here so it can be replaced by a real
   backend later. Returns demo text only — all product data is explicitly
   labeled as placeholder content. */
export function getDemoReply(prompt: string): { text: string; card?: DemoCard } {
  const p = prompt.toLowerCase();

  if (/laptop|coding|notebook|macbook|program/.test(p)) {
    return {
      text: [
        "Here's how I'd frame that decision — **demo logic**, not live data:",
        "- **Workload match** — what you run matters more than the model name: compilers and containers want cores, editors want a good screen",
        "- **Baseline demo spec** — at least 16 GB RAM, a current-generation CPU, and a high-resolution panel when supplied info allows",
        "- **Portability** — under roughly 1.5 kg if it commutes daily; battery at least 8 h of supplied runtime",
      ].join("\n"),
      card: LAPTOP_CARD,
    };
  }

  if (/headphone|earbud|speaker|audio|music|noise/.test(p)) {
    return {
      text: [
        "Demo suggestions for headphones — **placeholder logic** only:",
        "- **Type** — over-ear for focus at a desk, in-ear for commutes",
        "- **Priorities** — comfort and ANC before flashy extras",
        "- **Tier** — the ₹5,000 bracket is drawn as a placeholder budget in the card below",
      ].join("\n"),
      card: HEADPHONE_CARD,
    };
  }

  if (/compare|smartphone|phone|versus|vs\.?\b/.test(p)) {
    return {
      text: [
        "Comparing well is about deltas, not absolutes — demo framework:",
        "- **Round down to what you'll notice** — screen, battery, weight, storage",
        "- **Compare the slots, not the numbers** — in demo mode specs are placeholders, so check what belongs in each slot before trust-checking",
        "- **Price sanity** — list price alone is rarely the real floor; verified vendor quotes would fill this role in the live build",
      ].join("\n"),
      card: GADGET_CARD,
    };
  }

  if (/value|budget|under|cheap|money|afford|gadget/.test(p)) {
    return {
      text: [
        "Demo guidance for value picks:",
        "- **Define the ceiling** — a rupee amount you refuse to cross",
        "- **Score, don't browse** — 3 must-haves, 2 nice-to-haves; anything missing a must-have gets rejected",
        "- **Older flagship > new midrange** — a common heuristic worth verifying against real prices in the live build",
      ].join("\n"),
      card: GADGET_CARD,
    };
  }

  return {
    text: [
      "I'm running in **local demo mode**, so everything here is mocked UI content — no live products, prices, or reviews.",
      "What I can sketch: demo recommendation cards, buying frameworks for laptops, headphones, or phones, and how comparisons would render.",
    ].join("\n"),
  };
}
