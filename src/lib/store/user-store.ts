"use client";

/* User data store (Phase 6/7/8): preferences, wishlist, comparisons and price
   history. Remote mode is Supabase when NEXT_PUBLIC_SUPABASE_URL + a
   publishable key are configured; otherwise GUEST mode uses browser
   localStorage and is explicitly NOT synced across devices. */

import type { ShoppingPrefs } from "@/lib/prefs";
import { DEFAULT_PREFS, parsePrefs } from "@/lib/prefs";
import type { Product, PriceHistoryPoint } from "@/lib/products/schema";

export type StoreMode = "guest" | "supabase";

export interface WishlistItem {
  product: Product;
  targetPrice: string | null;
  history: PriceHistoryPoint[];
  addedAt: string;
}

export interface PrefsProfile {
  mode: StoreMode;
  /** When set in guest mode: why remote sync is inactive (sign-in, migration, error). */
  remoteNote?: string;
  getPrefs(): ShoppingPrefs;
  savePrefs(p: ShoppingPrefs): Promise<void> | void;
  clearPrefs(): void;
  getWishlist(): WishlistItem[];
  addToWishlist(product: Product): void;
  removeFromWishlist(productId: string): void;
  setTargetPrice(productId: string, target: string | null): void;
  recordObservation(productId: string, point: PriceHistoryPoint): boolean;
  /** True when an equivalent observation already exists (dedupe rule). */
  hasObservation(productId: string, point: PriceHistoryPoint): boolean;
  /** Register the UI refresh callback after the store is constructed (the
      async capability probe fires it when the honest final mode is known). */
  setNotify(cb: () => void): void;
}

/* ── Guest store (localStorage) ──────────────────────────────────────────── */

const K_PREFS = "orbit.guest.prefs";
const K_WISHLIST = "orbit.guest.wishlist";

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, v: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage full or unavailable — guest data is best-effort */
  }
}

function isProductLike(v: unknown): v is Product {
  const p = v as Product;
  return typeof p === "object" && p !== null && typeof p.id === "string" && typeof p.name === "string";
}

/** Store factory: resolves the persistence mode from env at call time.
    `onModeChange` fires once the remote capability probe settles, so the UI
    can re-render with the honest final mode. */
export function getStore(onModeChange?: () => void): PrefsProfile {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const key =
    (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "").trim();
  if (url && key) return supabaseStore(url, key, onModeChange); // remote candidate (Phase 7)
  return guestStore(); // guest fallback — explicit, no pretend sync
}

function guestStore(): PrefsProfile {
  const getWishlist = (): WishlistItem[] => {
    const raw = read<unknown[]>(K_WISHLIST);
    if (!Array.isArray(raw)) return [];
    return raw.filter((it): it is WishlistItem => {
      const o = it as WishlistItem;
      return isProductLike(o?.product) && Array.isArray(o.history);
    });
  };
  return {
    mode: "guest",
    getPrefs: () => parsePrefs(read<unknown>(K_PREFS)),
    savePrefs: (p) => write(K_PREFS, p),
    clearPrefs: () => {
      localStorage.removeItem(K_PREFS);
    },
    getWishlist,
    addToWishlist: (product) => {
      const items = getWishlist().filter((i) => i.product.id !== product.id);
      items.push({ product, targetPrice: null, history: [], addedAt: new Date().toISOString() });
      write(K_WISHLIST, items);
    },
    removeFromWishlist: (id) => write(K_WISHLIST, getWishlist().filter((i) => i.product.id !== id)),
    setTargetPrice: (id, target) => write(K_WISHLIST, getWishlist().map((i) => (i.product.id === id ? { ...i, targetPrice: target } : i))),
    hasObservation: (id, point) =>
      getWishlist().find((i) => i.product.id === id)?.history.some((h) => h.observedAt === point.observedAt && h.price === point.price) ?? false,
    recordObservation: (id, point) => {
      const items = getWishlist();
      const item = items.find((i) => i.product.id === id);
      if (!item || item.history.some((h) => h.observedAt === point.observedAt && h.price === point.price)) return false;
      item.history.push(point);
      write(K_WISHLIST, items);
      return true;
    },
    // guest mode never probes: nothing can change mode after construction
    setNotify: () => {},
  };
}

/* ── Supabase store (remote candidate; honest capability probe) ──────────── */

type SupabaseClientLike = import("@supabase/supabase-js").SupabaseClient;

function supabaseStore(url: string, key: string, onModeChange?: () => void): PrefsProfile {
  const client: SupabaseClientLike = createSupabaseClient(url, key);
  let notifyCb: (() => void) | undefined = onModeChange;
  const localPrefs = guestStore(); // local-first, so remote failures never lose data
  let signedIn: { userId: string } | null = null;

  const profile: PrefsProfile = {
    mode: "supabase",
    getPrefs: localPrefs.getPrefs,
    savePrefs: (p) => {
      localPrefs.savePrefs(p);
      if (!signedIn) return; // probe explains why on the UI; nothing is silently lost
      void client
        .from("shopping_preferences")
        .upsert({ user_id: signedIn.userId, data: p, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
    },
    clearPrefs: () => {
      localPrefs.clearPrefs();
      if (!signedIn) return;
      void client.from("shopping_preferences").delete().eq("user_id", signedIn.userId);
    },
    getWishlist: localPrefs.getWishlist,
    addToWishlist: (p) => {
      localPrefs.addToWishlist(p);
      if (!signedIn) return;
      void client
        .from("wishlist_items")
        .insert({ user_id: signedIn.userId, product: p, added_at: new Date().toISOString() })
        .then(({ error }) => {
          // Unique (user_id, product->>id) already exists → refresh its copy.
          if (error?.code === "23505")
            void client
              .from("wishlist_items")
              .update({ product: p })
              .eq("user_id", signedIn!.userId)
              .eq("product->>id", p.id);
        });
    },
    removeFromWishlist: (id) => {
      localPrefs.removeFromWishlist(id);
      if (!signedIn) return;
      void client.from("wishlist_items").delete().eq("user_id", signedIn.userId).eq("product->>id", id);
    },
    setTargetPrice: (id, target) => {
      localPrefs.setTargetPrice(id, target);
      if (!signedIn) return;
      void client
        .from("wishlist_items")
        .update({ target_price: target })
        .eq("user_id", signedIn.userId)
        .eq("product->>id", id);
    },
    hasObservation: localPrefs.hasObservation,
    recordObservation: (id, point) => {
      const ok = localPrefs.recordObservation(id, point);
      if (ok && signedIn)
        void client.from("price_observations").insert({
          user_id: signedIn.userId,
          product_id: id,
          observed_at: point.observedAt,
          price: point.price,
          veracity: point.veracity,
          source_url: point.sourceUrl,
        });
      return ok;
    },
    setNotify: (cb) => {
      notifyCb = cb;
    },
  };

  /* Capability probe (once, async): remote mode only applies with a real
     signed-in user AND reachable, migrated tables. Otherwise the profile
     downgrades to guest with an explicit note — never pretend-sync. */
  void (async () => {
    const note = (m: string): void => {
      profile.mode = "guest";
      profile.remoteNote = m;
    };
    try {
      const auth = await client.auth.getSession();
      const session = auth.data?.session ?? null;
      if (!session) {
        note("Supabase project is configured, but no signed-in user session exists — your data stays in this browser until sign-in is implemented.");
      } else {
        signedIn = { userId: session.user.id };
        const { error } = await client.from("wishlist_items").select("id").limit(1);
        if (error)
          note(
            error.code === "PGRST205"
              ? "Supabase project reachable, but its schema is not migrated yet — run supabase/migrations/0001_init.sql in the SQL editor."
              : "Supabase reachability check failed — staying in guest mode to protect your data.",
          );
      }
    } catch {
      note("Supabase is configured but unreachable — staying in guest mode to protect your data.");
    }
    notifyCb?.();
  })();

  return profile;
}

function createSupabaseClient(url: string, key: string): SupabaseClientLike {
  // Import is lazy + guarded: credentials absent → module never loads.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createClient } = require("@supabase/supabase-js") as typeof import("@supabase/supabase-js");
  return createClient(url, key, { auth: { persistSession: false } });
}

export { DEFAULT_PREFS, parsePrefs };
