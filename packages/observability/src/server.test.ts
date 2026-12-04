import { gunzipSync } from "node:zlib";
import type { Instrumentation } from "next";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createNextRequestErrorHandler, reportServerError } from "./server";

const env = {
  POSTHOG_PROJECT_TOKEN: "phc_fixture",
  POSTHOG_HOST: "https://ingest.example.test/",
  OBSERVABILITY_ENV: "preview",
  VERCEL_GIT_COMMIT_SHA: "abc123",
};
const nextContext: Parameters<Instrumentation.onRequestError>[2] = {
  routerKind: "App Router",
  routePath: "/api/students/[studentId]",
  routeType: "route",
  revalidateReason: undefined,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const mockFetch = () => vi.fn<Parameters<typeof fetch>, ReturnType<typeof fetch>>();

async function readBatch(init?: RequestInit): Promise<unknown> {
  const body = await new Response(init?.body).arrayBuffer();
  const encoding = new Headers(init?.headers).get("Content-Encoding");
  return JSON.parse(encoding === "gzip" ? gunzipSync(body).toString() : new TextDecoder().decode(body));
}

describe("Next request exception handler", () => {
  it("awaits a real SDK flush and never reads headers or the raw URL when a template is supplied", async () => {
    const fetchImpl = mockFetch().mockResolvedValue(new Response('{"results":{}}', { status: 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    const onRequestError: Instrumentation.onRequestError = createNextRequestErrorHandler({ app: "admin", env });
    const error = Object.assign(new TypeError("Store failed for Alice Mensah guardian@example.test"), {
      digest: "9966240172",
      body: "private-body",
    });
    const privateBuildPath = "/home/private-user/projects/melo/.next/server/app/api/route.js";
    const chunkId = "6f3b4ea5-2ab4-45de-afdd-f88079554f15";
    error.stack = `TypeError: ${error.message}\n    at route (${privateBuildPath}:20:9)`;
    vi.stubGlobal("_posthogChunkIds", {
      [`Error\n    at init (${privateBuildPath}:1:1)`]: chunkId,
    });
    const request = {
      path: "/api/students/raw-student-record?email=guardian@example.test",
      method: "PUT",
      get headers(): never { throw new Error("Headers must never be read"); },
    };

    await onRequestError(error, request, nextContext);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://ingest.example.test/i/v1/analytics/events");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer phc_fixture");
    const batch = await readBatch(init);
    expect(batch).toMatchObject({
      batch: [{
        event: "$exception", distinct_id: "server:preview:admin", options: { process_person_profile: false },
        properties: {
          app: "admin", environment: "preview", release: "abc123", runtime: "nodejs", surface: "route",
          route_template: "/api/students/:id", method: "PUT", digest: "9966240172", handled: false,
          $exception_type: "TypeError", $exception_message: "Unhandled server request exception",
          $exception_list: [{
            type: "TypeError", value: "Unhandled server request exception", stacktrace: {
              type: "raw", frames: [{
                filename: ".next/server/app/api/route.js", function: "route", lineno: 20, colno: 9, chunk_id: chunkId,
              }],
            },
          }],
          $geoip_disable: true,
        },
      }],
    });
    expect(JSON.stringify(batch)).not.toMatch(/Alice Mensah|raw-student-record|guardian@|private-body|email=|cookie|headers|private-user/);
  });

  it("omits route_template when Next does not supply a trusted routePath", async () => {
    const fetchImpl = mockFetch().mockResolvedValue(new Response('{"results":{}}', { status: 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    const onRequestError = createNextRequestErrorHandler({ app: "sites", env });
    await onRequestError(new Error("Page failed for Ada Mensah"), {
      path: "/s/northside-school/applications/ada-mensah?name=Alice#id", method: "get", headers: { cookie: "secret" },
    }, { ...nextContext, routePath: "", routeType: "render" });

    const batch = await readBatch(fetchImpl.mock.calls[0][1]) as { batch: Array<{ properties: Record<string, unknown> }> };
    expect(batch).toMatchObject({
      batch: [{ properties: { method: "GET", surface: "render", $exception_message: "Unhandled server request exception" } }],
    });
    expect(batch.batch[0].properties.route_template).toBeUndefined();
    expect(JSON.stringify(batch)).not.toMatch(/northside-school|ada-mensah|Ada Mensah|Alice/);
  });

  it("prefers OBSERVABILITY_ENV over NEXT_PUBLIC_OBSERVABILITY_ENV on the server", async () => {
    const fetchImpl = mockFetch().mockResolvedValue(new Response('{"results":{}}', { status: 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    await reportServerError(new Error("Server fault"), { app: "platform" }, {
      env: { ...env, OBSERVABILITY_ENV: "qa", NEXT_PUBLIC_OBSERVABILITY_ENV: "preview" },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("skips QA and expected errors and swallows delivery failures without retrying", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = mockFetch().mockRejectedValue(new Error("network down"));
    vi.stubGlobal("fetch", fetchImpl);
    const context = { app: "platform" } as const;
    await reportServerError(new Error("QA fault"), context, { env: { ...env, OBSERVABILITY_ENV: "qa" } });
    await reportServerError(new Error("Forbidden"), context, { env });
    expect(fetchImpl).not.toHaveBeenCalled();

    const onRequestError = createNextRequestErrorHandler({ app: "platform", env, timeoutMs: 200 });
    await expect(onRequestError(new Error("Backend down"), {
      path: "/api/students/121?auth=x", headers: {}, method: "POST",
    }, nextContext)).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("failed with a network error"));
  });

  it("finishes when the SDK request is aborted, even if fetch does not settle", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = mockFetch().mockImplementation(() => new Promise(() => {}));
    vi.stubGlobal("fetch", fetchImpl);
    await reportServerError(new Error("Hanging server upload"), { app: "www" }, { env, timeoutMs: 150 });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(true);
  }, 2_000);
});
