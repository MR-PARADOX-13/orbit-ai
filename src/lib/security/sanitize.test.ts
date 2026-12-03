import { describe, it, expect } from "vitest";
import {
  sanitizeUrl,
  isPrivateIp,
  isSafeUrl,
  sanitizeForPrompt,
  sanitizeTavilySnippet,
  sanitizeTitle,
  sanitizeProductListing,
  sanitizeProductListings,
  MAX_URL_LENGTH,
} from "@/lib/security/sanitize";

describe("security — SSRF protection", () => {
  it("rejects private IPv4 addresses", () => {
    expect(isPrivateIp("127.0.0.1")).toBe(true);
    expect(isPrivateIp("10.0.0.1")).toBe(true);
    expect(isPrivateIp("192.168.1.1")).toBe(true);
    expect(isPrivateIp("172.16.0.1")).toBe(true);
    expect(isPrivateIp("172.31.255.255")).toBe(true);
    expect(isPrivateIp("169.254.1.1")).toBe(true);
  });

  it("accepts public IPv4 addresses", () => {
    expect(isPrivateIp("8.8.8.8")).toBe(false);
    expect(isPrivateIp("1.1.1.1")).toBe(false);
    expect(isPrivateIp("198.51.100.1")).toBe(false);
  });

  it("rejects private IPv6 addresses", () => {
    expect(isPrivateIp("::1")).toBe(true);
    expect(isPrivateIp("fe80::1")).toBe(true);
    expect(isPrivateIp("fc00::1")).toBe(true);
  });

  it("rejects URLs with private IPs", () => {
    expect(sanitizeUrl("http://127.0.0.1/admin")).toBe("");
    expect(sanitizeUrl("http://10.0.0.1/admin")).toBe("");
    expect(sanitizeUrl("http://192.168.1.1/admin")).toBe("");
    expect(sanitizeUrl("http://172.16.0.1/admin")).toBe("");
  });

  it("accepts URLs with public IPs", () => {
    const result = sanitizeUrl("https://8.8.8.8/search");
    expect(result).toBe("https://8.8.8.8/search");
  });

  it("isSafeUrl rejects private IPs", () => {
    expect(isSafeUrl("http://127.0.0.1/")).toBe(false);
    expect(isSafeUrl("https://10.0.0.1/")).toBe(false);
    expect(isSafeUrl("https://8.8.8.8/")).toBe(true);
    expect(isSafeUrl("https://example.com/")).toBe(true);
  });

  it("isSafeUrl rejects non-http(s) schemes", () => {
    expect(isSafeUrl("ftp://example.com/")).toBe(false);
    expect(isSafeUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeUrl("data:text/html,<script>")).toBe(false);
  });

  it("isSafeUrl returns false for invalid input", () => {
    expect(isSafeUrl("not-a-url")).toBe(false);
    expect(isSafeUrl("")).toBe(false);
    expect(isSafeUrl(null as unknown as string)).toBe(false);
    expect(isSafeUrl(undefined as unknown as string)).toBe(false);
    expect(isSafeUrl(123 as unknown as string)).toBe(false);
  });
});

describe("security — sanitizeUrl", () => {
  it("sanitizes valid https URLs", () => {
    expect(sanitizeUrl("https://www.example.com/page")).toBe("https://www.example.com/page");
  });

  it("rejects javascript: URLs", () => {
    expect(sanitizeUrl("javascript:alert(1)")).toBe("");
  });

  it("rejects data: URLs", () => {
    expect(sanitizeUrl("data:text/html,<script>")).toBe("");
  });

  it("truncates long URLs", () => {
    const longUrl = "https://example.com/" + "a".repeat(500);
    const result = sanitizeUrl(longUrl);
    expect(result.length).toBeLessThanOrEqual(MAX_URL_LENGTH + 1);
    expect(result.endsWith("…")).toBe(true);
  });
});

describe("security — sanitizeForPrompt", () => {
  it("removes code fences", () => {
    expect(sanitizeForPrompt("text ```code``` more")).toBe("text  more");
  });

  it("removes script tags", () => {
    expect(sanitizeForPrompt("text <script>alert(1)</script> more")).toBe("text  more");
  });

  it("removes javascript: URLs", () => {
    expect(sanitizeForPrompt("click <a href='javascript:alert(1)'>here</a>")).toContain("blocked:");
  });

  it("truncates long strings", () => {
    const long = "a".repeat(500);
    const result = sanitizeForPrompt(long, 100);
    expect(result.length).toBe(101);
    expect(result.endsWith("…")).toBe(true);
  });
});

describe("security — sanitizeTavilySnippet", () => {
  it("sanitizes snippets", () => {
    expect(sanitizeTavilySnippet("Price ₹9,245")).toBe("Price ₹9,245");
    expect(sanitizeTavilySnippet(undefined)).toBe("");
  });
});

describe("security — sanitizeTitle", () => {
  it("sanitizes titles", () => {
    expect(sanitizeTitle("Product Name")).toBe("Product Name");
    expect(sanitizeTitle("<script>alert(1)</script>")).toBe("");
  });
});

describe("security — sanitizeProductListing", () => {
  it("sanitizes full listing", () => {
    const result = sanitizeProductListing({
      title: "Product Name",
      url: "https://example.com/p/1",
      snippet: "Great product ₹9,245",
      price: "₹9,245",
      vendor: "Example Store",
    });
    expect(result.title).toBe("Product Name");
    expect(result.url).toBe("https://example.com/p/1");
    expect(result.snippet).toContain("₹9,245");
    expect(result.price).toBe("₹9,245");
    expect(result.vendor).toBe("Example Store");
  });

  it("rejects private IP URLs in listings", () => {
    const result = sanitizeProductListing({
      title: "Product",
      url: "http://127.0.0.1/admin",
      snippet: "test",
      price: "₹100",
      vendor: "Store",
    });
    expect(result.url).toBe("");
  });
});

describe("security — sanitizeProductListings", () => {
  it("sanitizes arrays and limits to 5", () => {
    const listings = [
      { title: "A", url: "https://a.com/1", snippet: "a", price: "₹100", vendor: "A" },
      { title: "B", url: "https://b.com/2", snippet: "b", price: "₹200", vendor: "B" },
      { title: "C", url: "https://c.com/3", snippet: "c", price: "₹300", vendor: "C" },
      { title: "D", url: "https://d.com/4", snippet: "d", price: "₹400", vendor: "D" },
      { title: "E", url: "https://e.com/5", snippet: "e", price: "₹500", vendor: "E" },
      { title: "F", url: "https://f.com/6", snippet: "f", price: "₹600", vendor: "F" },
    ];
    const result = sanitizeProductListings(listings);
    expect(result.length).toBe(5);
  });
});
