"use client";

import { useState } from "react";
import type { ChatCard } from "@/lib/api-schema";
import { CheckIcon } from "@/components/icons";

/* Product glyph: simple line-art device inside a clay tile — fallback when no image */
function ProductGlyph() {
  return (
    <svg viewBox="0 0 64 64" className="h-12 w-12 sm:h-14 sm:w-14" aria-hidden="true">
      <rect x="12" y="16" width="40" height="26" rx="4" fill="#FBF8F1" stroke="#77766F" strokeWidth="2" />
      <rect x="17" y="21" width="30" height="16" rx="2" fill="#E9EEF6" stroke="#A9B9D3" strokeWidth="1.5" />
      <path d="M7 46h50l-4 5H11z" fill="#F3C49D" stroke="#D8B183" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="55.5" cy="12.5" r="4.5" fill="#233D63" />
      <circle cx="55.5" cy="12.5" r="1.6" fill="#F5F0E6" />
    </svg>
  );
}

export function ProductCard({ data }: { data: ChatCard }) {
  const [saved, setSaved] = useState(false);
  const demo = !data.isLive;
  const hasImage = !!data.imageUrl;

  return (
    <article
      aria-label={`${data.title} — ${demo ? "demo" : "live"} product card`}
      className="w-[min(26rem,100%)] rounded-clay bg-surface p-4 shadow-raised sm:p-5"
    >
      <div className="flex gap-4">
        <div className="clay-inset grid h-[104px] w-[104px] shrink-0 place-items-center overflow-hidden rounded-msg sm:h-[112px] sm:w-[112px]">
          {hasImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={data.imageUrl!}
              alt={`${data.title} product image`}
              className="h-full w-full object-cover object-center"
              loading="lazy"
              onError={(e) => { e.currentTarget.style.display = "none"; }}
            />
          ) : (
            <ProductGlyph />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="rounded-pill bg-navy px-2 py-0.5 text-xxs font-bold tracking-[0.08em] text-powder-tint uppercase">
              {data.badge}
            </span>
          </div>
          <h3 className="mt-1.5 truncate text-base font-bold text-ink">{data.title}</h3>
          <p className="mt-1 line-clamp-2 text-md leading-snug text-muted">{data.blurb}</p>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-xl font-extrabold text-navy">{data.price ? `₹${data.price}` : "price pending"}</span>
            <span className="text-xxs font-semibold tracking-[0.08em] text-ink-soft uppercase">
              {demo ? "not live data" : "verified source"}
            </span>
          </div>
        </div>
      </div>
      {data.specs.length > 0 ? (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Key requirements">
          {data.specs.map((spec) => (
            <li key={spec} className="rounded-pill bg-well px-2.5 py-1 text-xs font-medium text-ink-soft">
              {spec}
            </li>
          ))}
        </ul>
      ) : null}
      {data.alternates.length > 0 ? (
        <ol className="clay-inset mt-3 space-y-1.5 rounded-msg px-3 py-2.5" aria-label="Other ranked candidates">
          {data.alternates.map((alt, i) => (
            <li key={alt.title} className="min-w-0 text-xs leading-snug text-ink-soft">
              <span className="font-bold text-ink">{i + 2}. {alt.title}</span>
              {alt.why ? <span className="text-ink-soft"> — {alt.why}</span> : null}
            </li>
          ))}
        </ol>
      ) : null}
      <div className="mt-3.5 flex items-center gap-3">
        <button
          type="button"
          onClick={() => setSaved((s) => !s)}
          aria-pressed={saved}
          className="clay-btn flex items-center gap-2 rounded-pill px-4 py-2 text-sm font-bold"
        >
          {saved ? <CheckIcon className="h-4 w-4" strokeWidth={2.5} /> : null}
          {saved ? "Saved for comparison (demo)" : "Compare"}
        </button>
        <p className="min-w-0 text-xs text-ink-soft">{demo ? "Demo card — not live data" : "Web-discovered lead — verify before buying"}</p>
      </div>
    </article>
  );
}
