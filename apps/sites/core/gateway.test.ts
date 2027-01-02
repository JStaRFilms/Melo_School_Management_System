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
