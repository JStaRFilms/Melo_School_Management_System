function withObservabilityNextConfig(nextConfig, { app }) {
  const { POSTHOG_API_KEY, POSTHOG_PROJECT_ID, POSTHOG_SOURCEMAPS_DISABLED } = process.env;
  if (!POSTHOG_API_KEY?.trim() || !POSTHOG_PROJECT_ID?.trim() || POSTHOG_SOURCEMAPS_DISABLED === "true") {
    return nextConfig;
  }

  const { withPostHogConfig } = require("@posthog/nextjs-config");
  return withPostHogConfig(nextConfig, {
    personalApiKey: POSTHOG_API_KEY.trim(),
    projectId: POSTHOG_PROJECT_ID.trim(),
    host: process.env.POSTHOG_HOST?.trim() || process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || undefined,
    sourcemaps: {
      enabled: true,
      deleteAfterUpload: true,
      releaseName: `melo-${app}`,
      releaseVersion: process.env.VERCEL_GIT_COMMIT_SHA || process.env.OBSERVABILITY_RELEASE,
      // Match symbol sets by debug ID without adding the SDK's release metadata to events.
      releaseMode: "symbol-set",
    },
  });
}

module.exports = { withObservabilityNextConfig };
