"use client";

import { useRef, useState } from "react";
import { ArrowUpIcon, PaperclipIcon } from "@/components/icons";
import { useVoiceInput } from "@/lib/voice";
import { IMAGE_LIMITS } from "@/lib/image/vision";

const MIC_GLYPH = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="h-[18px] w-[18px]">
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0" />
    <path d="M12 18v3" />
  </svg>
);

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
  const [imageNote, setImageNote] = useState<string | null>(null);
  const [checkingImage, setCheckingImage] = useState(false);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const voice = useVoiceInput((t) => setValue((v) => (t ? `${v ? v + " " : ""}${t}` : v)));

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

  const onPickImage = async (file: File) => {
    setImageNote(null);
    // Client-side validation mirrors IMAGE_LIMITS (type + size)
    if (!IMAGE_LIMITS.types.includes(file.type)) {
      setImageNote("Only JPEG, PNG or WebP images are supported.");
      return;
    }
    if (file.size > IMAGE_LIMITS.maxBytes) {
      setImageNote("Image is larger than 5 MB.");
      return;
    }
    setCheckingImage(true);
    try {
      const form = new FormData();
      form.append("image", file);
      const res = await fetch("/api/image-search", { method: "POST", body: form });
      const data = (await res.json()) as { configured?: boolean; label?: string; attributes?: string[]; error?: string };
      if (!res.ok || data.error) {
        setImageNote(data.error ?? "Image analysis is unavailable right now.");
      } else if (data.configured === false) {
        setImageNote(data.label ?? "Image search is not configured yet — describe the product in text instead.");
      } else if (data.attributes?.length || data.label) {
        // Attributes are leads: they seed the text pipeline, never claim identity
        setValue((v) => `${v ? v + " " : ""}${[data.label, ...(data.attributes ?? [])].filter(Boolean).join(" ")}`);
        setImageNote("Read the attributes from your image below — edit them before sending.");
      }
    } catch {
      setImageNote("Image analysis failed; describe the product in text instead.");
    } finally {
      setCheckingImage(false);
      if (fileRef.current) fileRef.current.value = "";
    }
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
            placeholder={voice.state === "listening" ? "Listening… speak now, or edit the transcript before sending." : "Ask ORBIT anything about your next purchase…"}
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
            <label className="clay-icon-btn grid h-10 w-10 cursor-pointer place-items-center rounded-pill text-navy" aria-label="Attach a product photo (JPEG, PNG, WebP up to 5 MB)">
              <PaperclipIcon className="h-[18px] w-[18px]" />
              <input
                ref={fileRef}
                type="file"
                accept={IMAGE_LIMITS.types.join(",")}
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  void onPickImage(f);
                }}
                disabled={checkingImage || busy}
              />
            </label>
            <button
              type="button"
              className="clay-icon-btn grid h-10 w-10 place-items-center rounded-pill text-navy"
              aria-label={
                voice.state === "unsupported"
                  ? "Voice input not supported in this browser — using text only"
                  : voice.state === "listening"
                    ? "Stop voice input"
                    : voice.state === "denied"
                      ? "Microphone permission denied — check browser settings"
                      : "Start voice input"
              }
              aria-pressed={voice.state === "listening"}
              onClick={() => { voice.resetError(); voice.toggle(); }}
            >
              {voice.state === "listening" ? <span className="block h-3 w-3 rounded-full bg-clay" aria-hidden="true" /> : MIC_GLYPH}
            </button>
            <p className="hidden min-w-0 flex-1 truncate text-xs text-ink-soft sm:block" aria-live="polite">
              {voice.state === "denied"
                ? "Microphone permission denied — type instead."
                : voice.state === "unsupported"
                  ? "Voice input isn't supported in this browser — text works fine."
                  : checkingImage
                    ? "Reading your image…"
                    : busy && statusLabel
                      ? statusLabel + "…"
                      : "Enter to send · Shift+Enter for a new line"}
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
        {imageNote ? (
          <p className="mt-2 text-center text-xs text-ink-soft" role="status">
            {imageNote}
          </p>
        ) : null}
        <p className="mt-2.5 text-center text-xs text-ink-soft">
          AI recommendations may contain errors. Verify important details before buying.
        </p>
      </form>
    </div>
  );
}
