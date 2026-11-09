/* Canonical API response contract shared by the pipeline, /api/chat and the UI.
   Standardizers double as runtime validation: outbound payloads are coerced and
   bounded before they leave the server, and inbound cards are re-validated
   client-side. No runtime dependency. */

export interface ChatCardAlternate {
  title: string;
  why: string;
}

export interface ChatCard {
  badge: string;
  title: string;
  /** Empty string means "no verified price" — the card hides the price row. */
  price: string;
  blurb: string;
  /** Attribute chips (e.g. "16 GB RAM") — never ranked-product names. */
  specs: string[];
  /** Other ranked candidates, kept out of the spec strip. */
  alternates: ChatCardAlternate[];
  /** true only when the price/blurb come from a live product source. */
  isLive: boolean;
  /** Product image URL from the product's own page (og:image / JSON-LD). */
  imageUrl?: string | null;
}

export interface ChatChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatUsageItem {
  agent: string;
  model: string;
  tokens?: number;
}

export interface ChatReply {
  text: string;
  card: ChatCard | null;
}

export interface ChatSuccessResponse {
  reply: ChatReply;
  /** Present (truthy) whenever the reply carries structured demo/data caveats. */
  degraded?: string[];
  usage: ChatUsageItem[];
}

export interface ChatErrorResponse {
  error: string;
}

export type ChatApiResponse = ChatSuccessResponse | ChatErrorResponse;

/* ── Standardizers ───────────────────────────────────────────────────────── */

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function strArr(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is string => typeof x === "string")
    .map((s) => s.slice(0, 300))
    .slice(0, max);
}

/** Coerce unknown producer data into a validated ChatCard (never throws). */
export function standardizeCard(raw: unknown): ChatCard | null {
  if (!isObj(raw)) return null;
  const badge = typeof raw.badge === "string" && raw.badge.trim() ? raw.badge.slice(0, 60) : "Assistant suggestion";
  const title = typeof raw.title === "string" && raw.title.trim() ? raw.title.slice(0, 160) : null;
  if (!title) return null;
  const alternatesRaw = Array.isArray(raw.alternates) ? raw.alternates.filter(isObj) : [];
  return {
    badge,
    title,
    price: typeof raw.price === "string" ? raw.price.slice(0, 60) : "",
    blurb: typeof raw.blurb === "string" ? raw.blurb.slice(0, 600) : "",
    // Defensive: spec-shaped entries are scalar product names only
    specs: strArr(raw.specs, 6),
    alternates: alternatesRaw
      .filter((a) => typeof a.title === "string" && a.title.trim())
      .slice(0, 2)
      .map((a) => ({
        title: String(a.title).slice(0, 160),
        why: typeof a.why === "string" ? String(a.why).slice(0, 300) : "",
      })),
    isLive: raw.isLive === true,
    imageUrl: typeof raw.imageUrl === "string" && raw.imageUrl.trim() ? raw.imageUrl.slice(0, 400) : null,
  };
}

/** Validate a full /api/chat success body shape (for tests + client guards). */
export function isChatSuccessResponse(v: unknown): v is ChatSuccessResponse {
  if (!isObj(v) || !isObj(v.reply)) return false;
  const reply = v.reply as Record<string, unknown>;
  if (typeof reply.text !== "string") return false;
  if (reply.card !== null && !standardizeCard(reply.card)) return false;
  if (!Array.isArray(v.usage)) return false;
  return v.usage.every(
    (u) => isObj(u) && typeof (u as Record<string, unknown>).agent === "string" && typeof (u as Record<string, unknown>).model === "string",
  );
}
