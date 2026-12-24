import { expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { resolvePath, permanentRedirect, notFound, reqHeaders } = vi.hoisted(() => ({
  resolvePath: vi.fn(),
  permanentRedirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`REDIRECT:${url}`), { digest: `NEXT_REDIRECT;replace;${url};308;` });
  }),
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
  reqHeaders: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("./gateway", () => ({ resolvePath }));
vi.mock("../app/[[...slug]]/resolve", () => ({ resolvePath }));
vi.mock("next/headers", () => ({ headers: reqHeaders }));
vi.mock("next/navigation", () => ({ permanentRedirect, notFound }));

import { proxy, SITES_SEARCH_HEADER } from "../proxy";
import Page from "../app/[[...slug]]/page";
import { GET as applyGet } from "../app/apply/route";

const site = {
  redirectToCanonical: true,
  canonicalOrigin: "https://school.example.edu",
  activeHostname: "alias.example.edu",
  rendererKey: "school-core-synthetic-v1",
  rendererSchemaVersion: "1",
  schoolSlug: "synthetic-school",
  applicationLink: {
    version: "1",
    schoolSlug: "synthetic-school",
    href: "https://apply.example.edu/s/synthetic-school",
    availability: "open",
    intakeSlug: null,
    opensAt: null,
    closesAt: null,
  },
};

it("terminates unsafe paths and queries synchronously in proxy with zero backend calls", () => {
  resolvePath.mockClear();
  const ok = proxy(new NextRequest("https://alias.example.edu/?x=ok", { headers: { [SITES_SEARCH_HEADER]: "?spoof=1" } }));
  expect(ok.status).toBe(200);
  expect(ok.headers.get(`x-middleware-request-${SITES_SEARCH_HEADER}`)).toBe("?x=ok");
  expect(resolvePath).not.toHaveBeenCalled();

  const badQuery = proxy(new NextRequest("https://alias.example.edu/?x=%5c", { headers: { host: "alias.example.edu" } }));
  expect(badQuery.status).toBe(400);
  expect(badQuery.headers.get("x-middleware-next")).toBeNull();
  expect(badQuery.headers.get("x-robots-tag")).toContain("noindex");
  expect(badQuery.headers.get("cache-control")).toContain("no-store");
  expect(resolvePath).not.toHaveBeenCalled();
});

it("redirects known alias routes with safe query intact in RSC; denies admitted aliases lacking a valid redirect", async () => {
  permanentRedirect.mockClear();
  notFound.mockClear();
  resolvePath.mockResolvedValue({ status: "available", routeId: "home", site });
  reqHeaders.mockResolvedValue(new Headers({ host: "alias.example.edu", [SITES_SEARCH_HEADER]: "?lang=yo" }));

  await expect(Page({ params: Promise.resolve({}) })).rejects.toThrow("REDIRECT:https://school.example.edu/?lang=yo");
  expect(permanentRedirect).toHaveBeenCalledWith("https://school.example.edu/?lang=yo");

  resolvePath.mockResolvedValueOnce({
    status: "available",
    routeId: "home",
    site: { ...site, canonicalOrigin: "bad" },
  });
  reqHeaders.mockResolvedValueOnce(new Headers({ host: "alias.example.edu" }));
  await expect(Page({ params: Promise.resolve({}) })).rejects.toThrow("NOT_FOUND");
  expect(notFound).toHaveBeenCalled();
});

it("handles /apply foundation-link redirect via dedicated route handler with no-store and noindex", async () => {
  resolvePath.mockResolvedValueOnce({ status: "available", routeId: "home", site });
  const response = await applyGet(new Request("https://school.example.edu/apply", { headers: { host: "school.example.edu" } }));
  expect(response.status).toBe(307);
  expect(response.headers.get("location")).toBe("https://apply.example.edu/s/synthetic-school");
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("x-robots-tag")).toContain("noindex");

  resolvePath.mockResolvedValueOnce({
    status: "available",
    routeId: "home",
    site: { ...site, applicationLink: { ...site.applicationLink, availability: "paused" } },
  });
  const closed = await applyGet(new Request("https://school.example.edu/apply", { headers: { host: "school.example.edu" } }));
  expect(closed.status).toBe(400);
  expect(closed.headers.get("cache-control")).toContain("no-store");
});
