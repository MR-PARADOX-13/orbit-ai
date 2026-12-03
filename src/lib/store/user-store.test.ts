import { describe, it, expect, vi } from "vitest";
import { DEFAULT_PREFS, parsePrefs, prefsLine } from "@/lib/prefs";
import { getStore, type PrefsProfile } from "@/lib/store/user-store";
import { normalizeProduct } from "@/lib/products/schema";

/* localStorage stub so guest-mode store logic is testable in node */
function withLocalStorage(fn: () => void | Promise<void>): Promise<void> | void {
  const mem = new Map<string, string>();
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
  return fn();
}

describe("shopping prefs", () => {
  it("falls back to safe defaults on garbage input", () => {
    expect(parsePrefs("x")).toEqual(DEFAULT_PREFS);
    expect(parsePrefs({ condition: "hacked" })).toMatchObject({ condition: "either", currency: "INR" });
  });

  it("chains a one-line profile summary only from filled fields", () => {
    expect(prefsLine(DEFAULT_PREFS)).toBe("User saved profile: India/INR");
    const line = prefsLine(parsePrefs({ budget: "under ₹80,000", intendedUse: "coding" }));
    expect(line).toContain("budget under ₹80,000");
    expect(line).toContain("for coding");
  });
});

describe("guest user store (Supabase absent)", () => {
  const make = async (): Promise<PrefsProfile> => {
    let s!: PrefsProfile;
    await withLocalStorage(() => {
      s = getStore();
    });
    return s;
  };

  it("resolves to guest mode when no Supabase URL is configured", async () => {
    const s = await make();
    expect(s.mode).toBe("guest");
  });

  it("persists prefs and clears them", async () => {
    const s = await make();
    s.savePrefs(parsePrefs({ budget: "under ₹50,000" }));
    expect(s.getPrefs().budget).toBe("under ₹50,000");
    s.clearPrefs();
    expect(s.getPrefs().budget).toBeNull();
  });

  it("wishlist add/remove with product dedupe by id", async () => {
    const s = await make();
    const p = normalizeProduct({ title: "Laptop", url: "https://a.example.com/l" }, "tavily");
    s.addToWishlist(p);
    s.addToWishlist(p); // idempotent
    expect(s.getWishlist()).toHaveLength(1);
    s.setTargetPrice(p.id, "₹60,000");
    expect(s.getWishlist()[0].targetPrice).toBe("₹60,000");
    s.removeFromWishlist(p.id);
    expect(s.getWishlist()).toHaveLength(0);
  });

  it("appends deduped price observations, never overwrites history", async () => {
    const s = await make();
    const p = normalizeProduct({ title: "Laptop", url: "https://a.example.com/l" }, "tavily");
    s.addToWishlist(p);
    const obs = { observedAt: "2026-10-18T00:00:00Z", price: "₹61,000", veracity: "verified" as const, sourceUrl: p.sourceUrl };
    expect(s.recordObservation(p.id, obs)).toBe(true);
    expect(s.recordObservation(p.id, obs)).toBe(false); // exact dupe rejected
    expect(s.recordObservation(p.id, { ...obs, observedAt: "2026-10-19T00:00:00Z" })).toBe(true);
    const item = s.getWishlist().find((i) => i.product.id === p.id);
    expect(item?.history).toHaveLength(2);
  });
});

describe("supabase store (credentials set)", () => {
  it("downgrades to guest with an honest note when no signed-in session exists; local writes still work", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://orbit-unreachable.invalid");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    let s!: PrefsProfile;
    let modeChanged = false;
    await withLocalStorage(() => {
      s = getStore(() => {
        modeChanged = true;
      });
    });
    expect(s.mode).toBe("supabase"); // starts optimistic…
    await vi.waitFor(() => {
      expect(s.mode).toBe("guest"); // …downgrades: getSession is local-only → no session without sign-in
      expect(s.remoteNote).toContain("no signed-in user session");
      expect(modeChanged).toBe(true);
    });
    const p = normalizeProduct({ title: "Monitor", url: "https://a.example.com/m" }, "tavily");
    s.addToWishlist(p);
    expect(s.getWishlist()).toHaveLength(1); // local-first: nothing lost
    s.removeFromWishlist(p.id);
    expect(s.getWishlist()).toHaveLength(0);
    vi.unstubAllEnvs();
  });
});
