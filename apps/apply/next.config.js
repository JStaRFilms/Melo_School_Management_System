// eslint-disable-next-line @typescript-eslint/no-require-imports -- This Next config uses CommonJS.
const { withObservabilityNextConfig } = require("@school/observability/next-config");

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Emit the tenant icon in the initial document head, not streamed metadata.
  htmlLimitedBots: /.*/,
  transpilePackages: ["@school/auth", "@school/convex", "@school/observability", "@school/shared"],
};

module.exports = withObservabilityNextConfig(nextConfig, { app: "apply" });
