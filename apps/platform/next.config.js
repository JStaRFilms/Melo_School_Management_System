// eslint-disable-next-line @typescript-eslint/no-require-imports -- This Next config uses CommonJS.
const { withObservabilityNextConfig } = require("@school/observability/next-config");

/** @type {import('next').NextConfig} */
const nextConfig = {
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

module.exports = withObservabilityNextConfig(nextConfig, { app: "platform" });
