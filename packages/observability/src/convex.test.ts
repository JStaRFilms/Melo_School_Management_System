import { ConvexError } from "convex/values";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reportConvexError } from "./convex";

const env = {
  POSTHOG_PROJECT_TOKEN: "phc_fixture",
  OBSERVABILITY_ENV: "production",
  OBSERVABILITY_RELEASE: "release-abc",
  OBSERVABILITY_TENANT_HASH_SECRET: "test-secret",
};

afterEach(() => { vi.useRealTimers(); });

const mockFetch = () => vi.fn<Parameters<typeof fetch>, ReturnType<typeof fetch>>();

describe("Convex capture", () => {
  it("awaits a sanitized exception at the configured HTTP ingest endpoint", async () => {
    const fetchImpl = mockFetch().mockResolvedValue(new Response(null, { status: 200 }));
    const context = {
      functionName: "billing:reconcile",
      surface: "guardian@example.test",
      schoolId: "raw-school",
      tokenIdentifier: "issuer|private-identity",
      routeTemplate: "https://school.example/api/invoices/725?secret=private#token",
      cookies: "private-cookie",
    };
    await reportConvexError(new ConvexError("Settlement failed for Alice Mensah guardian@example.test"), {
      ...context,
      safeMessage: "Settlement failed",
    }, {
      env: { ...env, POSTHOG_HOST: "https://ingest.example.test///" }, fetchImpl,
    });

    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://ingest.example.test/capture/");
    expect(init).toMatchObject({ method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error" });
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      api_key: "phc_fixture",
      event: "$exception",
      properties: {
        app: "convex", environment: "production", release: "release-abc", runtime: "convex",
        distinct_id: "convex:production:billing:reconcile",
        function_name: "billing:reconcile", route_template: "/api/invoices/:id",
        school_id_hash: expect.stringMatching(/^school_[a-f0-9]{16}$/),
        $exception_type: "ConvexError", $exception_message: "Settlement failed",
        $process_person_profile: false, $geoip_disable: true,
      },
    });
    expect(init?.body).not.toMatch(/Alice Mensah|raw-school|private-identity|guardian@|school\.example|private-cookie|secret=|tokenIdentifier/);
  });

  it("gates isolated environments, filters expected errors, and defaults to US ingest", async () => {
    const fetchImpl = mockFetch().mockResolvedValue(new Response(null, { status: 200 }));
    const qa = { ...env, OBSERVABILITY_ENV: "qa", NEXT_PUBLIC_OBSERVABILITY_ENV: "production" };
    await reportConvexError(new Error("QA job crashed"), {}, { env: qa, fetchImpl });
    await reportConvexError(new ConvexError("Unauthorized"), {}, { env, fetchImpl });
    await reportConvexError(new ConvexError({ code: "UNAUTHENTICATED", message: "Sign in required" }), {}, { env, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();

    await reportConvexError(new Error("QA job crashed"), {}, { env: { ...qa, OBSERVABILITY_ENABLED: "true" }, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0][0]).toBe("https://us.i.posthog.com/capture/");
    expect(fetchImpl.mock.calls[0][1]?.body).toContain('"distinct_id":"convex:qa:backend"');
    expect(fetchImpl.mock.calls[0][1]?.body).toContain('"$exception_message":"Backend action exception"');
  });

  it("aborts at the deadline even if fetch never settles", async () => {
    vi.useFakeTimers();
    const fetchImpl = mockFetch().mockImplementation(() => new Promise(() => {}));
    const delivery = reportConvexError(new Error("Hung upload"), {}, { env, fetchImpl });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(delivery).resolves.toBeUndefined();
    expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("swallows a rejected fetch and clears the pending timer", async () => {
    vi.useFakeTimers();
    const fetchImpl = mockFetch().mockRejectedValue(new Error("network error"));
    await expect(reportConvexError(new Error("Network failure test"), {}, { env, fetchImpl })).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
