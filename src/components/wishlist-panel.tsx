"use client";

import { useMemo, useState } from "react";
import type { WishlistItem } from "@/lib/store/user-store";
import type { PriceHistoryPoint } from "@/lib/products/schema";

interface CheckResult {
  checked?: boolean;
  observation?: PriceHistoryPoint;
  message?: string;
  error?: string;
}

/* Wishlist + price tracker. History is append-only; manual "Check price" is
   the only automatic action (no paid background scheduler in free hosting). */

export function WishlistPanel({
  items,
  mode,
  remoteNote,
  onClose,
  onRemove,
  onTarget,
  onCheck,
  checking,
}: {
  items: WishlistItem[];
  mode: string;
  remoteNote?: string;
  onClose: () => void;
  onRemove: (id: string) => void;
  onTarget: (id: string, target: string | null) => void;
  onCheck: (item: WishlistItem) => Promise<CheckResult | null>;
  checking: string | null;
}) {
  return (
    <section aria-label="Wishlist" className="msg-in clay-inset flex flex-col gap-3 rounded-msg p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-ink">Wishlist & price tracker</h3>
        <button type="button" className="clay-icon-btn grid h-8 w-8 place-items-center rounded-pill" aria-label="Close wishlist" onClick={onClose}>
          ×
        </button>
      </div>
      {mode === "guest" ? (
        <p className="text-xs text-ink-soft">
          Guest mode: saved items live in this browser only and are <strong>not synced</strong> across devices.
          {remoteNote ? ` ${remoteNote}` : " Configure Supabase (project URL + SQL migration + sign-in) to sync them."}
        </p>
      ) : null}
      {items.length === 0 ? (
        <p className="text-xs text-ink-soft">Nothing saved yet — hover a web result and add it from the wish button, or ask ORBIT for products first.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((item) => <WishlistRow key={item.product.id} item={item} checking={checking === item.product.id} onRemove={onRemove} onTarget={onTarget} onCheck={onCheck} />)}
        </ul>
      )}
    </section>
  );
}

function WishlistRow({
  item,
  checking,
  onRemove,
  onTarget,
  onCheck,
}: {
  item: WishlistItem;
  checking: boolean;
  onRemove: (id: string) => void;
  onTarget: (id: string, target: string | null) => void;
  onCheck: (item: WishlistItem) => Promise<CheckResult | null>;
}) {
  const [target, setTarget] = useState(item.targetPrice ?? "");
  const [last, setLast] = useState<CheckResult | null>(null);
  const history = useMemo(() => item.history.filter((h) => h.price), [item.history]);
  const points = useMemo(() => history.map((h) => Number(String(h.price).replace(/[^0-9.]/g, "")) || 0), [history]);

  const check = async () => {
    setLast(null);
    const res = await onCheck(item);
    setLast(res);
  };

  return (
    <li className="flex flex-col gap-2 rounded-msg bg-well p-3" data-product-id={item.product.id}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-navy">{item.product.name}</p>
          <p className="text-xs text-ink-soft">
            Added {new Date(item.addedAt).toLocaleDateString("en-IN")}
            {item.product.sourceUrl ? <> · <a href={item.product.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">source</a></> : null}
          </p>
        </div>
        <button type="button" className="clay-icon-btn grid h-8 w-8 place-items-center rounded-pill" aria-label={`Remove ${item.product.name} from wishlist`} onClick={() => onRemove(item.product.id)}>
          🗑
        </button>
      </div>
      <div className="flex items-center gap-2">
        <label className="text-xs font-semibold text-ink-soft" htmlFor={`target-${item.product.id}`}>Target price</label>
        <input
          id={`target-${item.product.id}`}
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          placeholder="₹50,000"
          className="clay-input w-28 rounded-msg px-2 py-1 text-sm"
        />
        <button type="button" className="clay-btn rounded-pill px-3 py-1 text-xs" onClick={() => onTarget(item.product.id, target.trim() || null)}>
          Save
        </button>
      </div>
      <PriceHistoryChart points={points} />
      <p className="text-xs text-ink-soft" aria-live="polite">
        {history.length === 0
          ? "No observations recorded yet — check the price to start a history. Automatic alerts need a scheduler, which free hosting doesn't provide."
          : `Latest: ${history.at(-1)?.price} (source-stated${history.at(-1)?.veracity === "verified" ? ", verified lead" : ""}) · ${history.length} observations recorded`}
      </p>
      <div className="flex items-center gap-2">
        <button type="button" className="clay-btn rounded-pill px-3 py-1.5 text-xs font-bold" disabled={checking} onClick={() => { void check(); }}>
          {checking ? "Checking…" : "Check price"}
        </button>
      </div>
      {last ? (
        <p className="text-xs text-ink-soft" aria-live="polite">
          {last.error ? last.error : last.observation?.price ? `Latest source price: ${last.observation.price} · ${new Date(last.observation.observedAt).toLocaleString("en-IN")}` : last.message ?? ""}
        </p>
      ) : null}
    </li>
  );
}

function PriceHistoryChart({ points }: { points: number[] }) {
  if (points.length < 2) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const w = 200;
  const h = 40;
  const step = points.length > 1 ? w / (points.length - 1) : 0;
  const path = points
    .map((p, i) => {
      const x = i * step;
      const y = max === min ? h / 2 : h - ((p - min) / (max - min)) * (h - 4) - 2;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-10 w-full" role="img" aria-label={`Price history with ${points.length} observations, min ${min}, max ${max}. Only real observations are plotted.`}>
      <path d={path} fill="none" stroke="#233D63" strokeWidth="2" />
    </svg>
  );
}
