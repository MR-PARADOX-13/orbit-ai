"use client";

import { useRef, useState } from "react";
import { ArrowUpIcon, PaperclipIcon } from "@/components/icons";

export function Composer({
  onSend,
  busy,
  statusLabel,
}: {
  onSend: (text: string) => void;
  busy: boolean;
  statusLabel?: string | null;
}) {
  const [value, setValue] = useState("");
  const areaRef = useRef<HTMLTextAreaElement>(null);

  const canSend = value.trim().length > 0 && !busy;

  const grow = () => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  };

  const submit = () => {
    if (!canSend) return;
    onSend(value.trim());
    setValue("");
    requestAnimationFrame(() => {
      const el = areaRef.current;
      if (el) {
        el.style.height = "auto";
        el.focus();
      }
    });
  };

  return (
    <div className="shrink-0 px-3 pt-1 pb-4 sm:px-5 sm:pb-12">
      <form className="mx-auto w-full max-w-3xl" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="clay-inset clay-well mx-auto w-full rounded-[26px] p-2.5 shadow-float sm:p-3">
          <label htmlFor="orbit-input" className="sr-only">
            Message ORBIT AI
          </label>
          <textarea
            id="orbit-input"
            ref={areaRef}
            rows={1}
            value={value}
            placeholder="Ask ORBIT anything about your next purchase…"
            className="clay-input max-h-[200px] w-full px-1.5 py-1 text-base leading-relaxed sm:px-2.5"
            onChange={(e) => {
              setValue(e.target.value);
              grow();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <div className="mt-1 flex items-center gap-2 px-0.5">
            <button
              type="button"
              className="clay-icon-btn grid h-10 w-10 place-items-center rounded-pill text-navy"
              aria-label="Attach a file (disabled in demo)"
              disabled
            >
              <PaperclipIcon className="h-[18px] w-[18px]" />
            </button>
            <p className="hidden min-w-0 flex-1 truncate text-xs text-ink-soft sm:block" aria-live="polite">
              {busy && statusLabel ? statusLabel + "…" : "Enter to send · Shift+Enter for a new line"}
            </p>
            <button
              type="submit"
              className="clay-btn grid h-11 w-11 place-items-center rounded-pill"
              aria-label="Send message"
              disabled={!canSend}
            >
              <ArrowUpIcon className="h-[18px] w-[18px]" strokeWidth={2.4} />
            </button>
          </div>
        </div>
        <p className="mt-2.5 text-center text-xs text-ink-soft">
          AI recommendations may contain errors. Verify important details before buying.
        </p>
      </form>
    </div>
  );
}
