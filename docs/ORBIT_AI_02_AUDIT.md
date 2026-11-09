# ORBIT AI 0.2 — Stage 0 Audit Report

## Baseline Verification

| Check | Result |
|-------|--------|
| Tests (`npm test`) | **234 passed** (22 files) |
| TypeScript (`tsc --noEmit`) | **Clean** (exit 0) |
| Lint (`npm run lint`) | **0 errors**, 7 pre-existing warnings |
| Production build (`npm run build`) | **Successful** (7 routes) |
| Git | Branch `master`, HEAD `69005df` |

Working tree has 3 modified tracked files (`product-source.ts`, `product-source.test.ts`, `tsconfig.tsbuildinfo`) and 1 untracked (`dev.log`) — all pre-existing from the committed IPv4 networking fix and curated engine commits; none are part of this audit branch.

---

## Existing Functionality

### Stack
- Next.js 16 App Router, React 19, Tailwind CSS 4 (claymorphic theme)
- Mastra multi-agent orchestration (`src/lib/agents/orbit-workflow.ts`)
- Tavily web search (single shared search per request)
- Supabase optional remote persistence (RLS), guest localStorage fallback
- Curated smartphone catalogue (`src/lib/products/catalogue.ts`)

### API Routes
- `POST /api/chat` — full pipeline (spec → intent → discover → enrich → rank → validate → recommend), SSE streaming option, rate limiting, input validation, 90s deadline
- `POST /api/price-check` — live price verification with 30-min verified-price cache, 5-min failed-lookup cache, `force: true` bypass
- `POST /api/image-search` — image upload validation, 501 when `ORBIT_VISION_URL` absent

### Agents (7-step Mastra workflow)
1. **spec** — Specification agent (structured extraction)
2. **intent** — Orchestrator plan + deterministic discovery from spec
3. **discover** — Shared Tavily retrieval (cached)
4. **enrich** — Price agent + Reviews agent (parallel, bounded concurrency)
5. **rank** — Ranking agent + evidence-audit revision loop
6. **validate** — Normalize → hard gates → budget filter → dedupe → scoring → own-page verification
7. **recommend** — Final-answer agent + deterministic fallback

### Supporting Modules
- `src/lib/products/schema.ts` — Product record, normalization, dedupe, individual-product-page detection
- `src/lib/products/scoring.ts` — Explainable value-for-money scoring
- `src/lib/products/intent.ts` — Budget parsing, model tokens, priorities, hard gate
- `src/lib/products/page-extract.ts` — JSON-LD product page extraction (6s timeout, 300KB cap)
- `src/lib/products/extract-image.ts` — Image usability validation
- `src/lib/security/sanitize.ts` — Prompt injection / URL / title sanitization
- `src/lib/security/rate-limiter.ts` — In-memory sliding window (20 req/min per IP)
- `src/lib/security/cache.ts` — TTL cache (Tavily search cache)
- `src/lib/store/user-store.ts` — Guest localStorage + Supabase remote candidate with capability probe
- `src/lib/prefs.ts` — ShoppingPrefs validation (never throws)

---

## Verified Working Features

- Multi-agent shopping pipeline with per-phase fallbacks
- Chat API with SSE streaming, rate limiting, input validation
- Price-check API with caching and honest unverified-price labeling
- Image-search API gracefully returns 501 when unconfigured
- Guest mode (localStorage) fully functional without Supabase
- Supabase remote candidate with RLS-aware writes and capability probe
- Tavily live search (IPv4-forced, sanitized results, "Price not verified" honesty)
- Curated smartphone catalogue (21 products across ₹8K–₹53K)
- Curated recommendation engine (budget tier + priority filtering + scoring)
- 234 unit tests covering all modules

---

## Partially Implemented Features

| Feature | Status | Gap |
|---------|--------|-----|
| Supabase remote persistence | Schema + RLS defined | No auth UI / sign-in flow exists; cannot be exercised by signed-in user |
| Image search | Route returns 501 | No vision provider configured (`ORBIT_VISION_URL` unset) |
| Voice input | Client hook exists | Not wired into chat flow; browser-dependent |
| Indian product discovery | Code paths exist | Unverified against genuine products via live API; prices are "leads" |
| Mastra storage | In-memory only | Not durable on restart; not production-safe |

---

## Missing Features

1. **No second discovery provider** — Tavily is the only live source. If Tavily is unreachable (IPv6 NAT64 in this env), discovery degrades to heuristic only.
2. **No provider abstraction** — `getProductSource()` returns a Tavily-specific object; no shared interface for adding Gemini or other providers.
3. **No conversation memory** — Each `/api/chat` call is stateless; history is passed by client but no server-side conversation context (shortlist, budget, priorities across turns).
4. **No product identity verification** — Candidates are not canonically identified by brand/model/variant; similar-named products could be conflated.
5. **No evidence level tracking** — All lead data is treated uniformly; no VERIFIED / PARTIALLY_VERIFIED / UNVERIFIED / CONFLICTING / STALE states.
6. **No price state model** — No distinction between current verified, recently observed, stale, unknown, conflicting, unavailable prices.
7. **No comparison UI component** — ComparePanel exists but comparison logic is minimal.
8. **No image provenance tracking** — Images attached by heuristic matching; no source attribution.
9. **No evaluation dataset** — 100+ test queries for measurement not present.

---

## Architectural Weaknesses

1. **Tavily-only discovery** — Single point of failure for live research. No fallback provider.
2. **No provider interface** — Adding Gemini requires modifying `product-source.ts` directly rather than plugging into a shared interface.
3. **Stateless chat** — No conversation context persistence; follow-ups ("better camera", "compare first two") require client to resend full context.
4. **Mastra in-memory storage** — Build log warns: not durable on restart, not production-safe.
5. **Rate limiter in-memory only** — Single-instance; not suitable for multi-instance deployment without Redis/Upstash.
6. **`getClientIp()` uses Next.js `headers()`** — Behavior may vary outside Vercel.

---

## Security Concerns

| Concern | Status |
|---------|--------|
| API key in `.env.local` | Gitignored via `.env*`, not committed ✓ |
| Tavily key in headers | Server-side only ✓ |
| Supabase keys | `NEXT_PUBLIC_*` prefix — publishable key exposed to browser (by design for Supabase client) ✓ |
| SSRF | `sanitizeUrl()` allows only http/https ✓ |
| Prompt injection | `sanitizeForPrompt()` strips common patterns ✓ |
| Input validation | Chat (1–4000 chars, 1MB body), price-check (1–300 chars, 1MB body) ✓ |
| Rate limiting | 20 req/min per IP, in-memory ✓ |
| Secret logging | None observed ✓ |
| Mastra in-memory storage | Not production-safe (build warning) ⚠ |

---

## Existing Technical Debt

1. **3 unused imports** (pre-existing warnings): `ExtractedProduct` in `orbit-workflow.ts`, `isIndividualProductPage` in `product-source.ts`, `req` param in `rate-limiter.ts`
2. **Duplicate `buildGateQuery`/`gateProduct` logic** scattered between `intent.ts` and `orbit-workflow.ts` validate step
3. **No shared discovery provider interface** — each provider would need bespoke integration
4. **No conversation context module** — follow-up turns require full client-side state resend
5. **No image provenance module** — image matching is heuristic with no source attribution

---

## Recommended Implementation Sequence (Stages 1–11)

1. **Stage 1 — Gemini provider** (`src/lib/providers/gemini.ts`): Optional discovery provider with Google Search grounding. Shared provider interface under `src/lib/providers/`. No paid deps.
2. **Stage 2 — Unified discovery**: Provider selection (curated → Gemini → Tavily), bounded concurrency, caching, dedupe.
3. **Stage 3 — Product identity & evidence**: Canonical product identity (brand/model/variant), evidence levels (VERIFIED/PARTIALLY_VERIFIED/UNVERIFIED/CONFLICTING/STALE).
4. **Stage 4 — Price intelligence**: Price state model (current verified / recently observed / stale / unknown / conflicting / unavailable).
5. **Stage 5 — Conversation context**: Server-side conversation memory (category, budget, priorities, shortlist, comparison selection).
6. **Stage 6 — Personalization**: Reuse `scoreRank`/`gateProduct`/`dedupeProducts`; hard constraints enforced; explainable recommendations.
7. **Stage 7 — Comparisons**: 2–4 product side-by-side comparison with strengths/weaknesses/value.
8. **Stage 8 — Image reliability**: Provenance tracking, manufacturer/retailer priority, graceful missing-image handling.
9. **Stage 9 — Reliability/security**: SSRF, private IP protection, retry policies, cache correctness, error handling.
10. **Stage 10 — Testing**: 100+ query evaluation dataset; Gemini/discovery/conversation/recommendation/security tests.
11. **Stage 11 — UI**: Claymorphic theme preserved; product cards, evidence expansion, side-by-side comparisons, follow-up suggestions.

**Constraint:** Do not rewrite working functionality. Additive changes only. Preserve all 234 existing tests.