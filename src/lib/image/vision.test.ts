import { describe, it, expect, vi } from "vitest";
import { validateImage, getVisionProvider, describeImage } from "@/lib/image/vision";

describe("image upload validation", () => {
  it("accepts supported types within 5 MB", () => {
    expect(validateImage({ type: "image/jpeg", size: 1000 })).toEqual({ ok: true });
    expect(validateImage({ type: "image/webp", size: 4 * 1024 * 1024 })).toEqual({ ok: true });
  });

  it("rejects wrong type, empty and oversize files", () => {
    expect(validateImage({ type: "application/pdf", size: 10 }).ok).toBe(false);
    expect(validateImage({ type: "image/png", size: 0 }).ok).toBe(false);
    expect(validateImage({ type: "image/png", size: 6 * 1024 * 1024 }).ok).toBe(false);
  });
});

describe("vision provider", () => {
  it("is not configured without ORBIT_VISION_URL — explicit, never fake", () => {
    expect(getVisionProvider({}).kind).toBe("none");
  });

  it("describeImage returns an honest not-configured result", async () => {
    const res = await describeImage(Buffer.from("x"), "image/jpeg");
    expect(res.ok).toBe(false);
    expect(res.label).toMatch(/not configured|ORBIT_VISION_URL/i);
  });

  it("http provider: maps provider errors to graceful facts", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    try {
      vi.stubEnv("ORBIT_VISION_URL", "http://vision.local/analyze");
      const res = await describeImage(Buffer.from("x"), "image/jpeg");
      expect(res.ok).toBe(false);
      expect(res.label).toContain("HTTP 500");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
