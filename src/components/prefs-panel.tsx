"use client";

import { useState } from "react";
import type { ShoppingPrefs } from "@/lib/prefs";
import { DEFAULT_PREFS } from "@/lib/prefs";

/* Preferences editor (Phase 6). Simple delimited inputs — no extra deps.
   The mode label is always honest: guest = this browser only. */

export function PrefsPanel({
  mode,
  remoteNote,
  prefs,
  onClose,
  onSave,
}: {
  mode: string;
  remoteNote?: string;
  prefs: ShoppingPrefs;
  onClose: () => void;
  onSave: (p: ShoppingPrefs) => void;
}) {
  const [draft, setDraft] = useState<ShoppingPrefs>(prefs);
  const toList = (v: string) => v.split(",").map((s) => s.trim()).filter(Boolean);
  const toString = (v: string[]) => v.join(", ");
  const savedNote =
    mode === "guest" ? "Stored in this browser only (guest mode) — not synced." : "Saved to your account.";

  return (
    <section aria-label="Shopping preferences" className="msg-in clay-inset flex flex-col gap-3 rounded-msg p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-ink">Shopping preferences</h3>
        <button type="button" className="clay-icon-btn grid h-8 w-8 place-items-center rounded-pill" aria-label="Close preferences" onClick={onClose}>
          ×
        </button>
      </div>
      <p className="text-xs text-ink-soft">{savedNote}</p>
      {remoteNote ? <p className="text-xxs text-ink-soft">{remoteNote}</p> : null}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Field label="Country"><input className="clay-input rounded-msg px-2 py-1 text-sm" value={draft.country} onChange={(e) => setDraft({ ...draft, country: e.target.value })} /></Field>
        <Field label="Currency"><input className="clay-input rounded-msg px-2 py-1 text-sm" value={draft.currency} onChange={(e) => setDraft({ ...draft, currency: e.target.value })} /></Field>
        <Field label="Budget" help="e.g. under ₹80,000"><input className="clay-input rounded-msg px-2 py-1 text-sm" value={draft.budget ?? ""} onChange={(e) => setDraft({ ...draft, budget: e.target.value || null })} /></Field>
        <Field label="Intended use"><input className="clay-input rounded-msg px-2 py-1 text-sm" value={draft.intendedUse ?? ""} onChange={(e) => setDraft({ ...draft, intendedUse: e.target.value || null })} /></Field>
        <Field label="Preferred brands" help="comma-separated"><input className="clay-input rounded-msg px-2 py-1 text-sm" value={toString(draft.brands)} onChange={(e) => setDraft({ ...draft, brands: toList(e.target.value) })} /></Field>
        <Field label="Categories" help="comma-separated"><input className="clay-input rounded-msg px-2 py-1 text-sm" value={toString(draft.categories)} onChange={(e) => setDraft({ ...draft, categories: toList(e.target.value) })} /></Field>
        <Field label="Must-have features"><input className="clay-input rounded-msg px-2 py-1 text-sm" value={toString(draft.mustHaves)} onChange={(e) => setDraft({ ...draft, mustHaves: toList(e.target.value) })} /></Field>
        <Field label="Deal-breakers"><input className="clay-input rounded-msg px-2 py-1 text-sm" value={toString(draft.dealBreakers)} onChange={(e) => setDraft({ ...draft, dealBreakers: toList(e.target.value) })} /></Field>
        <Field label="Condition">
          <label className="flex items-center gap-3 text-xs text-ink">
            {(["new", "refurbished", "either"] as const).map((c) => (
              <span key={c} className="flex items-center gap-1">
                <input type="radio" name="condition" checked={draft.condition === c} onChange={() => setDraft({ ...draft, condition: c })} className="accent-clay" />
                {c}
              </span>
            ))}
          </label>
        </Field>
      </div>
      <div className="flex gap-2">
        <button type="button" className="clay-btn rounded-pill px-4 py-2 text-sm font-bold" onClick={() => onSave(draft)}>
          Save preferences
        </button>
        <button type="button" className="clay-btn rounded-pill px-4 py-2 text-sm font-bold" onClick={() => { setDraft(DEFAULT_PREFS); onSave(DEFAULT_PREFS); }}>
          Reset
        </button>
      </div>
    </section>
  );
}

function Field({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-bold text-ink-soft">
      {label}
      {children}
      {help ? <span className="font-normal">{help}</span> : null}
    </label>
  );
}
