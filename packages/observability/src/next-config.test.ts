import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { withObservabilityNextConfig }: typeof import("@school/observability/next-config") =
  require("@school/observability/next-config");

beforeEach(() => {
  for (const key of ["POSTHOG_API_KEY", "POSTHOG_PROJECT_ID", "POSTHOG_SOURCEMAPS_DISABLED",
    "POSTHOG_HOST", "NEXT_PUBLIC_POSTHOG_HOST", "VERCEL_GIT_COMMIT_SHA", "OBSERVABILITY_RELEASE", "TURBOPACK", "WEBPACK"]) {
    vi.stubEnv(key, "");
  }
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("CommonJS Next config", () => {
  const config = { reactStrictMode: true };

  it("returns the same config when either credential is absent or uploads are disabled", () => {
    expect(withObservabilityNextConfig(config, { app: "admin" })).toBe(config);
    vi.stubEnv("POSTHOG_API_KEY", "phx_test_key");
    expect(withObservabilityNextConfig(config, { app: "admin" })).toBe(config);
    vi.stubEnv("POSTHOG_PROJECT_ID", "123");
    vi.stubEnv("POSTHOG_SOURCEMAPS_DISABLED", "true");
    expect(withObservabilityNextConfig(config, { app: "admin" })).toBe(config);
  });

});
