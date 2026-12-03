import { NextResponse } from "next/server";
import { getProductSource } from "@/lib/agents/product-source";
import { isIndividualProductPage } from "@/lib/products/schema";
import { classifySource, SOURCE_TIER_RANK } from "@/lib/products/product-identity";
import { getCachedPrice, setCachedPrice, type PricePoint } from "@/lib/products/price-cache";

interface PriceCheckBody {
  query?: unknown;
  /** When true, bypasses the 30-minute verified-price cache and fetches fresh. */
  force?: unknown;
}

export async function POST(req: Request) {
  const contentLength = req.headers.get("content-length");
  if (contentLength && Number(contentLength) > 1_000_000) {
    return NextResponse.json({ error: "Request body too large." }, { status: 413 });
  }

  let body: PriceCheckBody;
  try {
    body = (await req.json()) as PriceCheckBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const query = typeof body.query === "string" ? body.query.trim() : "";
  if (!query || query.length > 300) {
    return NextResponse.json({ error: "Query must be 1-300 characters." }, { status: 400 });
  }
  const force = body.force === true;

  // Reuse a verified price for up to 30 minutes unless an explicit refresh is requested.
  if (!force) {
    const cached = getCachedPrice(query);
    if (cached) {
      return NextResponse.json({
        checked: true,
        observation: cached,
        message: cached.price === null ? "No price stated by the source — nothing was assumed." : undefined,
        fromCache: true,
      });
    }
  }

  const src = getProductSource();
  if (src.kind === "none") {
    return NextResponse.json(
      { error: src.reason ?? "Live price checking is not configured. Set PRODUCT_DATA_SOURCE=tavily and TAVILY_API_KEY." },
      { status: 503 },
    );
  }

  try {
    const rows = await src.search({ q: `${query} price India INR buy`.slice(0, 300) });
    if (!rows.length) {
      return NextResponse.json(
        { checked: false, message: "No price information found for that product right now.", observations: [] },
        { status: 200 },
      );
    }
    // A product page with a stated price beats an editorial snippet with one.
    const hasPrice = (r: (typeof rows)[number]) => r.price !== "Price not verified";
    const isProduct = (r: (typeof rows)[number]) =>
      isIndividualProductPage(r.url ?? null, r.title, hasPrice(r));
    const tier = (r: (typeof rows)[number]) => SOURCE_TIER_RANK[classifySource(r.url ?? null)];
    const ranked = [...rows].sort(
      (a, b) =>
        tier(b) - tier(a) ||
        Number(isProduct(b) && hasPrice(b)) - Number(isProduct(a) && hasPrice(a)),
    );
    const priced =
      ranked.find((r) => isProduct(r) && hasPrice(r)) ??
      ranked.find(hasPrice) ??
      ranked[0];
    const point: PricePoint = {
      observedAt: priced.retrievedAt ?? new Date().toISOString(),
      price: hasPrice(priced) ? priced.price : null,
      veracity: hasPrice(priced) && isProduct(priced) ? ("verified" as const) : ("unverified" as const),
      sourceUrl: priced.url ?? null,
    };
    setCachedPrice(query, point);
    return NextResponse.json({
      checked: true,
      observation: point,
      message:
        point.price === null
          ? "The source does not state a current price — nothing was assumed."
          : undefined,
      sources: rows.map((r) => ({ title: r.title, url: r.url, snippet: r.snippet, retrievedAt: r.retrievedAt, price: r.price })),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: msg.includes("rate limited") ? "Search provider rate limited; retry in a moment." : "Live price check failed; try again shortly." },
      { status: 502 },
    );
  }
}
