// eslint-disable-next-line @typescript-eslint/no-require-imports -- This Next config uses CommonJS.
const { withObservabilityNextConfig } = require("@school/observability/next-config");

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Emit the tenant icon in the initial document head, not streamed metadata.
  htmlLimitedBots: /.*/,
  reactStrictMode: true,
  transpilePackages: [
    "@convex-dev/better-auth",
    "@school/auth",
    "@school/convex",
    "@school/observability",
    "@school/shared",
    "@school/ui",
    "better-auth",
  ],
};

module.exports = withObservabilityNextConfig(nextConfig, { app: "portal" });
