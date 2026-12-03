"use client";

import { useMemo, useEffect, useRef, useCallback } from "react";
import { compareProducts } from "@/lib/products/compare";
import type { Product } from "@/lib/products/schema";

/* Side-by-side comparison for 2-4 selected products. Values every product
   doesn't have are shown as "unavailable" — never treated as a difference. */

export function ComparePanel({
  products,
  requirements,
  budget,
  category,
  onClose,
  onPriority,
}: {
  products: Product[];
  requirements: string[];
  budget?: string;
  category?: string;
  onClose: () => void;
  onPriority?: (label: string) => void;
}) {
  const result = useMemo(
    () => compareProducts(products.slice(0, 4), requirements, budget, category ?? "gadgets"),
    [products, requirements, budget, category],
  );

  const tableRef = useRef<HTMLTableElement>(null);
  const priorityButtonsRef = useRef<HTMLButtonElement[]>([]);

  // Focus management: focus close button on mount
  useEffect(() => {
    const closeBtn = tableRef.current?.closest("section")?.querySelector('[aria-label="Close comparison"]') as HTMLElement;
    closeBtn?.focus();
  }, []);

  // Keyboard navigation for priority buttons
  const handleKeyDown = useCallback((e: React.KeyboardEvent, index: number) => {
    const buttons = priorityButtonsRef.current;
    if (e.key === "ArrowRight" && index < buttons.length - 1) {
      e.preventDefault();
      buttons[index + 1]?.focus();
    } else if (e.key === "ArrowLeft" && index > 0) {
      e.preventDefault();
      buttons[index - 1]?.focus();
    } else if (e.key === "Escape") {
      onClose();
    }
  }, [onClose]);

  if (result.columns.length < 2) return null;

  return (
    <section
      aria-label="Product comparison"
      className="msg-in clay-inset flex flex-col gap-3 rounded-msg p-4"
      ref={tableRef}
    >
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-ink">Compare</h3>
        <button
          type="button"
          className="clay-icon-btn grid h-8 w-8 place-items-center rounded-pill"
          aria-label="Close comparison"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] text-left text-xs">
          <thead>
            <tr>
              <th scope="col" className="p-1 font-bold text-ink-soft">Attribute</th>
              {result.columns.map((c) => (
                <th key={c.id} scope="col" className="p-1 font-bold text-navy">{c.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row) => (
              <tr key={row.attribute} className="border-t border-ink-soft/10">
                <th scope="row" className="p-1 font-semibold text-ink-soft">{row.attribute}</th>
                {row.values.map((v, i) => (
                  <td key={i} className="p-1 text-ink">{v ?? <span className="text-ink-soft">unavailable</span>}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.differences.length > 0 ? (
        <p className="text-xs text-ink-soft" aria-live="polite">
          Differs meaningfully: {result.differences.map((d) => d.attribute).join(", ")}.
        </p>
      ) : null}
      {result.winner ? (
        <div className="flex flex-col gap-1 rounded-msg bg-well p-3">
          <p className="text-sm font-bold text-navy" aria-live="polite">
            For your stated use: {result.winner.name}
          </p>
          <p className="text-xs text-ink-soft">{result.winner.why}</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Reprioritize comparison">
            {["budget fit", "requirement fit", "source evidence"].map((label, i) => (
              <button
                key={label}
                ref={(el) => { priorityButtonsRef.current[i] = el as HTMLButtonElement; }}
                type="button"
                className="clay-btn self-start rounded-pill px-3 py-1 text-xs"
                onClick={() => onPriority?.(label)}
                onKeyDown={(e) => handleKeyDown(e, i)}
              >
                Prioritize {label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
