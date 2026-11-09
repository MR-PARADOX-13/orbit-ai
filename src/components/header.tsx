import { PlusIcon } from "@/components/icons";
import { OrbitMark } from "@/components/orbit-mark";

interface HeaderAction {
  onOpen: () => void;
  badge?: string;
}

export function Header({
  onNewChat,
  prefs,
  wishlist,
}: {
  onNewChat: () => void;
  prefs?: HeaderAction;
  wishlist?: HeaderAction;
}) {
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
              Live-web shopping companion · products are unverified leads until a source states otherwise
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          {wishlist ? (
            <button
              type="button"
              onClick={wishlist.onOpen}
              className="clay-btn hidden rounded-pill px-4 py-2.5 text-sm font-bold sm:flex sm:px-5"
              aria-label="Open wishlist and price tracker"
            >
              Wishlist ♥
            </button>
          ) : null}
          {prefs ? (
            <button
              type="button"
              onClick={prefs.onOpen}
              className="clay-btn hidden rounded-pill px-4 py-2.5 text-sm font-bold sm:flex sm:px-5"
              aria-label="Open shopping preferences"
            >
              Prefs
            </button>
          ) : null}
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
