import { describe, expect, it } from "vitest";
import { fallbackFavicon, tenantFaviconHref } from "../tenant-favicon";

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
});
