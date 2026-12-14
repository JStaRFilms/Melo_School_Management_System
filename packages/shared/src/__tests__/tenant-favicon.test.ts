// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fallbackFavicon, faviconBranchCookie, faviconBranchForSession, persistFaviconBranch, syncTenantFavicon, tenantFaviconHref } from "../tenant-favicon";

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

  it("persists the branch hint across restarts for the session lifetime and clears on reset", () => {
    const cookies: string[] = [];
    const spy = vi.spyOn(document, "cookie", "set").mockImplementation(value => { cookies.push(value); });
    const now = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      persistFaviconBranch("session_1", "schoola", new Date(now + 7 * 24 * 60 * 60 * 1000));
      persistFaviconBranch("session_1", "schoola");
      persistFaviconBranch("session_1", null);
    } finally {
      spy.mockRestore();
      nowSpy.mockRestore();
    }
    expect(cookies[0]).toContain(`${faviconBranchCookie}=session_1.schoola;`);
    expect(cookies[0]).toContain("Max-Age=604800");
    expect(cookies[1]).toContain("Max-Age=2592000");
    expect(cookies[2]).toContain(`${faviconBranchCookie}=;`);
    expect(cookies[2]).toContain("Max-Age=0");
  });
});
