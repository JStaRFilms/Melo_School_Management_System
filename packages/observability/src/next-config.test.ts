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

  it.each([["vercel-sha", "vercel-sha"], ["", "manual-release"]])(
    "passes build-only configuration to the installed Webpack wrapper",
    async (sha, releaseVersion) => {
      vi.stubEnv("POSTHOG_API_KEY", "phx_test_key");
      vi.stubEnv("POSTHOG_PROJECT_ID", "123");
      vi.stubEnv("WEBPACK", "1");
      vi.stubEnv("POSTHOG_HOST", "https://eu.i.posthog.com");
      vi.stubEnv("VERCEL_GIT_COMMIT_SHA", sha);
      vi.stubEnv("OBSERVABILITY_RELEASE", "manual-release");
      const wrapped = withObservabilityNextConfig(config, { app: "admin" });
      expect(wrapped).toBeTypeOf("function");
      if (typeof wrapped !== "function") throw new Error("Expected Next config callback");
      const resolved = await wrapped("phase-production-build", { defaultConfig: {} });
      expect(resolved).toMatchObject({
        reactStrictMode: true,
        outputFileTracingExcludes: { "*": [".next/server/**/*.map"] },
      });
      if (!resolved.webpack) throw new Error("Expected PostHog Webpack hook");
      const webpack = { plugins: [] };
      Reflect.apply(resolved.webpack, undefined, [webpack, {}]);
      expect(webpack.plugins).toEqual([expect.objectContaining({
        resolvedConfig: expect.objectContaining({
          projectId: "123", personalApiKey: "phx_test_key", host: "https://eu.i.posthog.com",
          sourcemaps: expect.objectContaining({
            enabled: true, deleteAfterUpload: true, releaseName: "melo-admin", releaseVersion, releaseMode: "symbol-set",
          }),
        }),
      })]);
    },
  );
});
