// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { fallbackFavicon, faviconBranchForSession, syncTenantFavicon, tenantFaviconHref } from "../tenant-favicon";

const logoUrl = "https://qa.example.test/api/storage/school-logo?existing=1";

describe("tenant favicon", () => {
  it("changes the cache key when the same logo URL is updated", () => {
    expect(tenantFaviconHref({ logoUrl, logoUpdatedAt: 12 })).toBe(`${logoUrl}&v=12`);
    expect(tenantFaviconHref({ logoUrl, logoUpdatedAt: 13 })).toBe(`${logoUrl}&v=13`);
  });

  it("returns the Melo icon when the resolved school has no logo", () => {
    expect(tenantFaviconHref({ logoUrl: null })).toBe(fallbackFavicon);
    expect(tenantFaviconHref(null)).toBe(fallbackFavicon);
  });

  it("ignores a saved branch hint from a different session", () => {
    expect(faviconBranchForSession("session_1.schoola", "session_1")).toBe("schoola");
    expect(faviconBranchForSession("session_1.schoola", "session_2")).toBeUndefined();
    expect(faviconBranchForSession("session_1.school/a", "session_1")).toBeUndefined();
  });

  it("replaces stale branded icons with one fallback and removes competing links", () => {
    const dom = document.implementation.createHTMLDocument();
    dom.head.insertAdjacentHTML("beforeend", '<link rel="icon" href="/icon.png" sizes="32x32" type="image/png"><link rel="shortcut icon" href="/stale.png"><link rel="apple-touch-icon" href="/apple.png">');
    syncTenantFavicon(dom, tenantFaviconHref({ logoUrl, logoUpdatedAt: 12 }));
    expect(dom.querySelector('link[rel="icon"]')?.getAttribute("href")).toBe(`${logoUrl}&v=12`);
    expect(dom.querySelector('link[rel="icon"]')?.hasAttribute("sizes")).toBe(false);
    syncTenantFavicon(dom, tenantFaviconHref({ logoUrl: null }));
    expect(Array.from(dom.head.querySelectorAll("link"), link => [link.rel, link.getAttribute("href")])).toEqual([["icon", fallbackFavicon]]);
  });
});
