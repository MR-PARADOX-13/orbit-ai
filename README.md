# ORBIT AI

A Next.js shopping companion that researches products with LLM agents backed by
live web search (Tavily). Every recommendation is an **unverified lead** until a
source explicitly states a fact (price, rating, stock): unverified prices read
"Price not verified.", reviews are labelled as patterns, and every reply cites
its sources.

## Stack

| Layer | Tech |
|---|---|
| App | Next.js 16 (App Router), React 19, Tailwind 4 (claymorphic theme) |
| LLM agents | OpenAI-compatible gateway, six routed agents (see below) |
| Web search | Tavily REST API (single shared search per request) |
| State | Guest mode (localStorage) or Supabase (Postgres + RLS) |
| Tests | 79 vitest unit tests (`npm test`) |

## Architecture

`POST /api/chat` runs a pipeline in `src/lib/agents/pipeline.ts`:

1. **Orchestrator** routes the request and extracts requirements (budget, category, must-haves — also merged from saved preferences).
2. **Discovery** agent proposes candidate products/specs.
3. One **shared Tavily search** for the product + budget + "price in India INR".
4. **Price** agent extracts price leads from real snippets (or "Price not verified"), **Ranking** scores, **Evidence** audits honesty, **Final answer** composes markdown + Sources links.
5. Plugin degrades gracefully: any agent hitting a provider error drops out with a visible `degradeReason` — demo paths are labelled "demo build".

Responses return `{ reply, products, sources, usage }`; `products` have passed
`normalizeProduct` (schema-clamped, deduped, scored) and carry `priceVeracity`
details. `POST /api/price-check` refreshes one wishlist item's price observation
into the guest/user store. `POST /api/image-search` accepts a multipart photo
(501 until `ORBIT_VISION_URL` is configured).

The client (`src/app/page.tsx`) renders the reply, a web-lead strip (compare
checkboxes, ♥ wishlist, ↻ price check), ComparePanel (2–4 products,
explainable factors, "prioritize" re-ranking), WishlistPanel (append-only price
history + SVG chart + honest "no scheduler on free hosting" note), and the
PrefsPanel (budget/currency/country/must-haves — stored via
`src/lib/store/user-store.ts`, guest until Supabase env is present).

## Env vars

Copy `.env.example` to `.env.local` (server side, never commit):

- `OPENAI_API_KEY` **or** `OPENAI_BASE_URL` + `OPENAI_GATEWAY_API_KEY`
- `ORBIT_DEFAULT_MODEL` (+ optional per-agent overrides `ORBIT_MODEL_*`)
- `PRODUCT_DATA_SOURCE=tavily` + `TAVILY_API_KEY` — live web leads (free tier)
- `PRODUCT_DATA_SOURCE=googlecse` + `GOOGLE_CSE_ID` + `GOOGLE_CSE_KEY` (or `GOOGLE_API_KEY`) — Google Programmable Search results with real product links
- `PRODUCT_DATA_SOURCE=serpapi` + `SERPAPI_API_KEY` — Google Shopping results with product links
- `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` —
  remote profile persistence; missing URL → guest mode (localStorage)
- `ORBIT_VISION_URL` + `ORBIT_VISION_API_KEY` — optional image-search vision

## Run + verify

```bash
npm install --legacy-peer-deps   # React 19 peer ranges
npm test                         # 79 vitest tests
npm run lint && npx tsc --noEmit
npm run build
npm run dev                      # http://localhost:3000
```

## Supabase migration

`schemas/` → apply `supabase/migrations/0001_init.sql` (preferences, wishlist,
comparisons, price observations; owner-only RLS via `auth.uid()`).

**Remote mode needs all three:** project URL + publishable key in env, the SQL
migration applied, **and a signed-in user session** (auth UI is not implemented
yet — no user-specific remote persistence is claimed). The store probes
capabilities at startup: without a session it stays in honest **guest mode**
and the Prefs/Wishlist panels show exactly why. Writes are local-first, so
remote failures never lose data. Never disable RLS or expose a service-role
key to the browser.

## Honesty rules

- Heuristic price checklists and review patterns are model-derived, NOT
  scraped facts.
- A price displays only from an explicit source statement; otherwise
  "Price not verified."
- Product snippets are search-result leads — source title/URL are shown for
  every lead so users can verify before buying.
