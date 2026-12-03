"use client";

import { useState } from "react";
import type { CSSProperties } from "react";
import type { Product } from "@/lib/products/schema";
import type { SourceRef } from "@/components/demo";

/* Web-discovered product cards: every card is a LIVE search lead with real
   source metadata. Unverified fields are labelled, never invented — only
   source-stated prices, host-matched images, individual product pages. */

export function ProductStrip({
  products,
  sources,
  selected,
  onToggle,
  onSearch,
  onSave,
}: {
  products: Product[];
  /** Retrieval sources returned alongside the products (matched per card). */
  sources?: SourceRef[];
  selected: string[];
  onToggle: (id: string) => void;
  onSearch: (query: string) => void;
  onSave?: (p: Product) => void;
}) {
  if (!products.length) return null;
  return (
    <section aria-label="Web-discovered products" className="flex w-full flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-[0.08em] text-ink-soft">
          Products (from live web) ({selected.length}/4 selected for compare)
        </h3>
        {selected.length >= 2 ? <CompareHint count={selected.length} /> : null}
      </div>
      <ul className="grid grid-cols-1 gap-3 xs:grid-cols-2 sm:grid-cols-3">
        {products.slice(0, 6).map((p, i) => (
          <ProductCardTile
            key={p.id}
            product={p}
            index={i}
            checked={selected.includes(p.id)}
            source={matchSource(p, sources)}
            onToggle={onToggle}
            onSearch={onSearch}
            onSave={onSave}
          />
        ))}
      </ul>
    </section>
  );
}

function CompareHint({ count }: { count: number }) {
  return <span className="text-xxs font-semibold text-ink-soft">{count} selected — open a table below</span>;
}

/** Source image with an honest placeholder: broken/missing URLs never render
    a broken image or a guessed one. */
function ProductImage({ src, alt, name }: { src?: string | null; alt: string; name: string }) {
  const [broken, setBroken] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const show = src && !broken;
  return (
    <div className="relative aspect-[4/3] w-full overflow-hidden rounded-chip bg-well">
      {show ? (
        // eslint-disable-next-line @next/next/no-img-element -- remote lead images, not local static assets
        <img
          src={src ?? ""}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          className={`h-full w-full object-contain transition-opacity ${loaded ? "opacity-100" : "opacity-0"}`}
          onLoad={() => setLoaded(true)}
          onError={() => setBroken(true)}
        />
      ) : null}
      {!show || !loaded ? (
        <div className="absolute inset-0 grid place-items-center" aria-hidden="true">
          <svg viewBox="0 0 64 64" className="h-9 w-9 opacity-70" aria-hidden="true">
            <circle cx="32" cy="32" r="12.5" fill="var(--color-clay)" opacity="0.85"></circle>
            <ellipse cx="32" cy="32" rx="24" ry="8.5" fill="none" stroke="var(--color-navy)" strokeWidth="2.4" strokeLinecap="round" transform="rotate(-18 32 32)" opacity="0.35"></ellipse>
          </svg>
        </div>
      ) : null}
      {show && !loaded ? null : (
        <span className="sr-only">{`No image available for ${name}`}</span>
      )}
    </div>
  );
}

function RatingRow({ rating, count }: { rating: number | null; count: number | null }) {
  // A rating/review count appears ONLY when the source text stated them.
  if (rating === null && count === null) return null;
  return (
    <p className="flex items-center gap-1 text-xxs font-semibold text-ink-soft">
      <svg viewBox="0 0 24 24" className="h-3 w-3 fill-clay" aria-hidden="true">
        <path d="M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.2 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8L12 2z" />
      </svg>
      {rating !== null ? `${rating}/5` : null}
      {rating !== null && count !== null ? " · " : null}
      {count !== null ? `${count.toLocaleString("en-IN")} reviews (source-stated)` : rating !== null ? "(source-stated)" : null}
    </p>
  );
}

function ProductCardTile({
  product,
  index,
  checked,
  source,
  onToggle,
  onSearch,
  onSave,
}: {
  product: Product;
  index: number;
  checked: boolean;
  source: SourceRef | null;
  onToggle: (id: string) => void;
  onSearch: (q: string) => void;
  onSave?: (p: Product) => void;
}) {
  const retailer = product.retailer ?? (product.productUrl ? hostOf(product.productUrl) : null);
  const src = product.imageUrl ?? null; // never a webpage URL — placeholder shows instead
  return (
    <li
      className="card-in clay-raised flex flex-col gap-2 rounded-msg p-2.5"
      style={{ "--stagger": `${Math.min(index, 5) * 60}ms` } as CSSProperties}
    >
      <div className="tile-media">
        <ProductImage src={src} alt={retailer ? `${product.name} — image from ${retailer}` : product.name} name={product.name} />
      </div>
      {product.productUrl ? (
        <a
          href={product.productUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="line-clamp-2 min-w-0 text-sm font-bold leading-snug text-navy underline-offset-2 hover:underline"
        >
          {product.name}
        </a>
      ) : (
        <span className="line-clamp-2 min-w-0 text-sm font-bold leading-snug text-navy">{product.name}</span>
      )}
      <p className="min-w-0 truncate text-xxs text-ink-soft">
        {retailer ?? "source unknown"} · {new Date(product.retrievedAt).toLocaleDateString("en-IN")}
      </p>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-extrabold text-navy" aria-label="price">
          {product.price ?? (product.priceVeracity === "unverified" ? "Price not verified." : "No price stated")}
        </p>
        <span
          className={`shrink-0 rounded-pill px-1.5 py-0.5 text-xxs font-bold uppercase ${
            product.priceVeracity === "verified" ? "bg-navy text-powder-tint" : "bg-well text-ink-soft"
          }`}
        >
          {product.priceVeracity === "verified" ? "verified lead" : "unverified"}
        </span>
      </div>
      <RatingRow rating={product.rating} count={product.reviewCount} />
      {product.priceConflicts?.length ? (
        <p className="min-w-0 rounded-chip bg-well px-2 py-1 text-xxs leading-snug text-ink-soft" role="note" aria-label="Conflicting price reports">
          Sources disagree: {product.priceConflicts.join(" · ")}
        </p>
      ) : null}
      <Evidence product={product} source={source} />
      <div className="mt-auto flex items-center justify-between gap-1.5">
        {product.productUrl ? (
          <a
            href={product.productUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="clay-btn flex-1 rounded-pill px-2.5 py-1.5 text-center text-xs font-bold text-clay-ink"
          >
            View product
          </a>
        ) : null}
        <label className="flex shrink-0 cursor-pointer items-center gap-1 text-xs font-semibold text-ink-soft" title="Include in comparison">
          <input type="checkbox" checked={checked} onChange={() => onToggle(product.id)} className="accent-clay" aria-label={`Include ${product.name} in comparison`} />
          <span aria-hidden="true">cmp</span>
        </label>
        {onSave ? (
          <button
            type="button"
            className="clay-icon-btn grid h-8 w-8 shrink-0 place-items-center rounded-pill text-navy"
            aria-label={`Save ${product.name} to wishlist`}
            onClick={() => onSave(product)}
          >
            ♥
          </button>
        ) : null}
        <button
          type="button"
          className="clay-icon-btn grid h-8 w-8 shrink-0 place-items-center rounded-pill text-navy"
          aria-label={`Check the current price of ${product.name}`}
          onClick={() => onSearch(product.name)}
        >
          ↻
        </button>
      </div>
    </li>
  );
}

/** Newest retrieval source that backs this card (URL first, then title). */
function matchSource(product: Product, sources?: SourceRef[]): SourceRef | null {
  if (!sources?.length) return null;
  const urls = [product.productUrl, product.sourceUrl].filter((u): u is string => !!u);
  const byUrl = sources.find((s) => s.url && urls.includes(s.url));
  if (byUrl) return byUrl;
  const name = product.name.trim().toLowerCase();
  return sources.find((s) => s.title.trim().toLowerCase() === name) ?? null;
}

function Evidence({ product, source }: { product: Product; source: SourceRef | null }) {
  const link = source?.url || product.sourceUrl || product.productUrl || null;
  const retrieved = source?.retrievedAt ?? product.retrievedAt;
  const priceNote =
    product.price !== null
      ? product.priceVeracity === "verified"
        ? `${product.price} (source-stated)`
        : `${product.price} (snapshot, not re-checked)`
      : "Not stated by the source";
  return (
    <details className="min-w-0 rounded-chip bg-well px-2 py-1 text-xxs leading-snug text-ink-soft">
      <summary className="cursor-pointer font-bold">Evidence</summary>
      <dl className="mt-1 flex flex-col gap-0.5">
        <div className="flex gap-1">
          <dt className="font-semibold">Source:</dt>
          <dd className="min-w-0 truncate">
            {link ? (
              <a href={link} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                {hostOf(link) ?? link}
              </a>
            ) : (
              "Curated catalogue snapshot — no live page"
            )}
          </dd>
        </div>
        <div className="flex gap-1">
          <dt className="font-semibold">Retrieved:</dt>
          <dd>{retrieved ? new Date(retrieved).toLocaleDateString("en-IN") : "unknown"}</dd>
        </div>
        <div className="flex gap-1">
          <dt className="font-semibold">Price:</dt>
          <dd>{priceNote}</dd>
        </div>
        <div className="flex gap-1">
          <dt className="font-semibold">Availability:</dt>
          <dd>{product.availability ?? "not stated"}</dd>
        </div>
      </dl>
      {source?.snippet ? <p className="mt-1 line-clamp-3 opacity-90">{source.snippet}</p> : null}
    </details>
  );
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}
