"use client";

/* Small hook mirroring the guest/user store into React state. The store is a
   module-level singleton (created once, never during render bookkeeping); the
   capability probe notifies via setNotify AFTER mount. Snapshot re-reads after
   any write or mode change. Hydration: first paint uses guest defaults. */

import { useEffect, useState } from "react";
import { getStore, type StoreMode, type WishlistItem, type PrefsProfile } from "@/lib/store/user-store";
import type { ShoppingPrefs } from "@/lib/prefs";
import { parsePrefs } from "@/lib/prefs";

interface StoreSnapshot {
  mode: StoreMode;
  remoteNote?: string;
  prefs: ShoppingPrefs;
  wishlist: WishlistItem[];
}

const EMPTY: StoreSnapshot = { mode: "guest", prefs: parsePrefs({}), wishlist: [] };

let storeSingleton: PrefsProfile | undefined;
/** One store per browser session; created lazily on first access. */
function theStore(): PrefsProfile {
  storeSingleton ??= getStore();
  return storeSingleton;
}

function readSnapshot(store: PrefsProfile): StoreSnapshot {
  return { mode: store.mode, remoteNote: store.remoteNote, prefs: store.getPrefs(), wishlist: store.getWishlist() };
}

export function useStoreState(): {
  mode: StoreMode;
  remoteNote?: string;
  prefs: ShoppingPrefs;
  wishlist: WishlistItem[];
  store: PrefsProfile;
  refresh: () => void;
} {
  const [version, setVersion] = useState(0);
  // Macrotask defer: any store callback is always off the render path.
  const refresh = () => setTimeout(() => setVersion((v) => v + 1), 0);
  const store = theStore(); // stable identity across renders
  const [snap, setSnap] = useState<StoreSnapshot>(EMPTY);

  useEffect(() => {
    store.setNotify(refresh);
    // Deferred read: localStorage is client-only; sync after mount.
    const t = setTimeout(() => setSnap(readSnapshot(store)), 0);
    return () => clearTimeout(t);
  }, [store, version]);

  return { ...snap, store, refresh };
}
