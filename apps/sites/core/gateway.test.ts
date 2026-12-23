import { afterEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const action = vi.fn();
vi.mock("convex/browser", () => ({ ConvexHttpClient: class { action = action; } }));
import { resolve, resolvePath, resolvePathForHost, assetBytes } from "./gateway";

const previous = {
  url: process.env.CONVEX_URL,
  site: process.env.CONVEX_SITE_URL,
  secret: process.env.SITES_GATEWAY_SECRET,
  hosts: process.env.SITES_PRODUCTION_CUSTOM_HOSTS,
};

afterEach(() => {
  vi.restoreAllMocks();
  action.mockReset();
  for (const [name, val] of Object.entries({
    CONVEX_URL: previous.url,
    CONVEX_SITE_URL: previous.site,
    SITES_GATEWAY_SECRET: previous.secret,
    SITES_PRODUCTION_CUSTOM_HOSTS: previous.hosts,
  })) {
    if (val === undefined) delete process.env[name];
    else process.env[name] = val;
  }
});

it("denies missing configuration and never calls backend for forwarded-only Host", async () => {
  delete process.env.SITES_GATEWAY_SECRET;
  expect((await resolve(new Headers({ host: "school.example.edu" }), "home")).status).toBe("unavailable");
  process.env.SITES_GATEWAY_SECRET = "x".repeat(32);
  process.env.CONVEX_URL = "https://convex.example.edu";
  process.env.CONVEX_SITE_URL = "https://convex-site.example.edu";
  expect((await resolve(new Headers({ "x-forwarded-host": "school.example.edu" }), "home")).status).toBe("unavailable");
  expect(action).not.toHaveBeenCalled();
});

it("validates direct host/path calls and keeps non-render lookups uncached", async () => {
  process.env.SITES_PRODUCTION_CUSTOM_HOSTS = "school.example.edu";
  process.env.SITES_GATEWAY_SECRET = "x".repeat(32);
  process.env.CONVEX_URL = "https://convex.example.edu";
  process.env.CONVEX_SITE_URL = "https://convex-site.example.edu";
  for (const host of ["school.example.edu:443", "school.example.edu,evil.example.edu", "preview.vercel.app", "evil.example.edu"]) {
    expect((await resolvePathForHost(host, "/")).status).toBe("unavailable");
  }
  for (const path of ["//evil.example.edu", "/%2e%2e/contact", "/../contact", "/about?x=1"]) {
    expect((await resolvePathForHost("school.example.edu", path)).status).toBe("unavailable");
  }
  expect((await resolvePath(new Headers({ "x-forwarded-host": "school.example.edu" }), "/")).status).toBe("unavailable");
  expect(action).not.toHaveBeenCalled();
  action.mockResolvedValue({ status: "unavailable" });
  const headers = new Headers({ host: "SCHOOL.EXAMPLE.EDU." });
  await resolvePath(headers, "/");
  await resolvePath(headers, "/");
  expect(action).toHaveBeenCalledTimes(2);
  expect(action.mock.calls[0][1]).toMatchObject({ hostname: "school.example.edu", path: "/" });
});

it("streams published asset bytes with private/no-store headers and caps responses at 5 MB", async () => {
  process.env.SITES_PRODUCTION_CUSTOM_HOSTS = "school.example.edu";
  process.env.SITES_GATEWAY_SECRET = "x".repeat(32);
  process.env.CONVEX_URL = "https://convex.example.edu";
  process.env.CONVEX_SITE_URL = "https://convex-site.example.edu";
  const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "Content-Type": "image/png", "Content-Length": "4" } }),
  );
  const response = await assetBytes(new Headers({ host: "school.example.edu", "x-forwarded-host": "evil.example.edu" }), "asset12345");
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("content-length")).toBe("4");
  expect(fetcher.mock.calls[0][1]?.headers).toMatchObject({ "X-Sites-Hostname": "school.example.edu" });
  expect(await response.arrayBuffer()).toEqual(new Uint8Array([137, 80, 78, 71]).buffer);

  fetcher.mockResolvedValueOnce(new Response("https://storage.example/private", { status: 302 }));
  const redirectDenied = await assetBytes(new Headers({ host: "school.example.edu" }), "asset12345");
  expect(redirectDenied.status).toBe(404);
  expect(redirectDenied.headers.get("cache-control")).toBe("private, no-store");

  fetcher.mockResolvedValueOnce(new Response(new Uint8Array(16), { headers: { "Content-Type": "image/png", "Content-Length": "5000001" } }));
  const oversizedHeader = await assetBytes(new Headers({ host: "school.example.edu" }), "asset12345");
  expect(oversizedHeader.status).toBe(404);
  expect(oversizedHeader.headers.get("cache-control")).toBe("private, no-store");

  fetcher.mockResolvedValueOnce(new Response(new Uint8Array(5_000_001), { headers: { "Content-Type": "image/png" } }));
  const oversizedStream = await assetBytes(new Headers({ host: "school.example.edu" }), "asset12345");
  await expect(oversizedStream.arrayBuffer()).rejects.toThrow(/maximum allowed size/i);
});
