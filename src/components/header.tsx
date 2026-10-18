import { PlusIcon } from "@/components/icons";
import { OrbitMark } from "@/components/orbit-mark";

export function Header({ onNewChat }: { onNewChat: () => void }) {
  return (
    <header className="relative z-20 shrink-0 px-4 pt-4 sm:px-6 sm:pt-5">
      <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-full bg-[radial-gradient(circle_at_33%_28%,#FFFFFF_0%,#FFFDF9_45%,#EDE5D6_80%,#D3C7B3_100%)] shadow-raised-sm">
            <OrbitMark spin className="h-8 w-8" />
          </span>
          <div className="leading-tight">
            <h1 className="text-lg font-extrabold tracking-[0.14em] text-navy">
              ORBIT <span className="text-clay-deep">AI</span>
            </h1>
            <p className="mt-0.5 hidden text-xs text-ink-soft sm:block">
              Your intelligent shopping companion
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <span
            title="This UI is a frontend demo — responses are mocked locally"
            className="hidden items-center gap-1.5 rounded-full bg-well px-3 py-1.5 text-xxs font-semibold tracking-[0.09em] text-navy uppercase shadow-dot md:flex"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-clay" aria-hidden="true" />
            Demo · no backend
          </span>
          <button
            type="button"
            onClick={onNewChat}
            className="clay-btn flex items-center gap-2 rounded-pill px-4 py-2.5 text-sm font-bold sm:px-5"
          >
            <PlusIcon className="h-4 w-4" strokeWidth={2.6} />
            New Chat
          </button>
        </div>
      </div>
    </header>
  );
}
