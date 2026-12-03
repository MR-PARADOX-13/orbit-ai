import type { ReactNode } from "react";
import {
  HeadphonesIcon,
  LaptopIcon,
  SmartphoneIcon,
  TagIcon,
} from "@/components/icons";
import GlowCursor from "@/components/GlowCursor";

function Chip({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="clay-chip flex min-h-11 items-center gap-2.5 rounded-chip px-4 py-2.5 text-md font-semibold text-ink"
    >
      <span className="text-clay-deep">{icon}</span>
      {label}
    </button>
  );
}

const CHIPS: { label: string; icon: ReactNode }[] = [
  { label: "Best laptop for coding", icon: <LaptopIcon className="h-4.5 w-4.5" /> },
  { label: "Compare smartphones", icon: <SmartphoneIcon className="h-4.5 w-4.5" /> },
  { label: "Best headphones under ₹5,000", icon: <HeadphonesIcon className="h-4.5 w-4.5" /> },
  { label: "Find value-for-money gadgets", icon: <TagIcon className="h-4.5 w-4.5" /> },
];

function WelcomeCursor() {
  // Read media queries synchronously on first render to avoid cascading updates
  const isTouch = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  const reducedMotion = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (isTouch || reducedMotion) return null;

  return (
    <GlowCursor
      color="#f3c49d"
      secondaryColor="#e87536"
      intensity={0.45}
      trailWidth={1.5}
      linger={0.6}
      glow={0.35}
      hotspot={0.3}
      followSpeed={0.4}
      grain={0}
      clickBurst={false}
      quality="medium"
      theme="light"
      blendMode="normal"
      maxDevicePixelRatio={2}
      enabled={true}
      className="pointer-events-none"
    />
  );
}

export function Welcome({ onPrompt, busy }: { onPrompt: (text: string) => void; busy: boolean }) {
  return (
    <section aria-label="Welcome" className="relative grid min-h-full place-items-center px-5 py-10">
      <WelcomeCursor />
      <div
        aria-hidden="true"
        className="clay-sphere-orange floaty rounded-full pointer-events-none absolute top-[18%] left-[6%] h-11 w-11 opacity-90 [animation-delay:-2s] sm:top-[24%] sm:left-[10%] sm:h-14 sm:w-14"
      />
      <div
        aria-hidden="true"
        className="clay-sphere-blue floaty rounded-full pointer-events-none absolute bottom-[20%] right-[7%] h-8 w-8 opacity-90 [animation-delay:-4s] sm:bottom-[26%] sm:right-[13%] sm:h-11 sm:w-11"
      />

      <div className="relative z-[1] w-full max-w-2xl text-center">
        <p className="text-xxs font-bold tracking-[0.28em] text-clay-deep uppercase">
          AI shopping companion
        </p>
        <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">
          Find your next <span className="text-clay">favorite.</span>
        </h2>
        <p className="mx-auto mt-4 max-w-md text-md leading-relaxed text-muted">
          ORBIT AI helps you compare products, weigh what matters, and make
          informed shopping decisions — without drowning in tabs.
        </p>

        <div className="mt-10 flex flex-wrap justify-center gap-3">
          {CHIPS.map((chip) => (
            <Chip
              key={chip.label}
              icon={chip.icon}
              label={chip.label}
              onClick={() => onPrompt(chip.label)}
              disabled={busy}
            />
          ))}
        </div>

        <p className="mt-9 text-xs text-ink-soft">
          Everything below this line is local demo content — no servers, no tracking.
        </p>
      </div>
    </section>
  );
}
