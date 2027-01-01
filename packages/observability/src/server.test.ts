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

describe("Next request exception handler", () => {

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
