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

});
