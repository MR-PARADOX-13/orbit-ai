"use client";

/* Voice input (Phase 12) via Web Speech API. Explicit mic control holds the
   permission; unsupported browsers get a text-only experience. Audio is never
   recorded or stored — recognition streams internally and we keep only the
   editable transcript the user chooses to submit. */

import { useCallback, useRef, useState } from "react";

type SpeechResultEvent = {
  results: { length: number; [i: number]: { [j: number]: { transcript: string } } };
  resultIndex: number;
};

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  onresult: ((ev: SpeechResultEvent) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
};

function getRecognition(): SpeechRecognitionLike | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

export type VoiceState = "idle" | "listening" | "unsupported" | "denied" | "error";

export function useVoiceInput(onTranscript: (text: string) => void) {
  const [state, setState] = useState<VoiceState>("idle");
  const [transcript, setTranscript] = useState("");
  const recRef = useRef<SpeechRecognitionLike | null>(null);

  const toggle = useCallback(() => {
    if (state === "listening") {
      recRef.current?.stop();
      setState("idle");
      return;
    }
    const rec = getRecognition();
    if (!rec) {
      setState("unsupported"); // browser can't listen: text-only fallback
      return;
    }
    recRef.current = rec;
    rec.lang = "en-IN";
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (ev) => {
      let text = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const alt = ev.results[i]?.[0];
        if (alt?.transcript) text += alt.transcript;
      }
      if (text.trim()) setTranscript(text.trim());
      onTranscript(text.trim());
    };
    rec.onerror = (ev) => {
      if (ev.error === "not-allowed") setState("denied");
      else setState("error");
    };
    rec.onend = () => {
      recRef.current = null;
      setState("idle"); // onend always follows either stop() or a result/stream end
    };
    try {
      rec.start();
      setState("listening");
    } catch {
      setState("error");
    }
  }, [state, onTranscript]);

  const resetError = useCallback(() => {
    if (state === "error" || state === "denied") setState(getRecognition() ? "idle" : "unsupported");
  }, [state]);

  return { state, transcript, toggle, resetError };
}
