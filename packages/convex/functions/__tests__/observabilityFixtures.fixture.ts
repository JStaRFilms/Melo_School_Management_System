import { vi } from "vitest";

export function captureObservability(fetchOther?: (url: string) => Promise<Response>) {
  const bodies: string[] = [];
  vi.stubEnv("OBSERVABILITY_ENV", "qa");
  vi.stubEnv("OBSERVABILITY_ENABLED", "true");
  vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test_token");
  vi.stubEnv("POSTHOG_HOST", "https://posthog.test");
  vi.stubEnv("OBSERVABILITY_TENANT_HASH_SECRET", "test-tenant-hash-secret");
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url !== "https://posthog.test/capture/") {
      if (fetchOther) return await fetchOther(url);
      throw new Error(`Unexpected fetch in observability test: ${url}`);
    }
    if (typeof init?.body !== "string") throw new Error("Missing exception body");
    bodies.push(init.body);
    return new Response(null, { status: 204 });
  });
  return bodies;
}
