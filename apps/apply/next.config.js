// eslint-disable-next-line @typescript-eslint/no-require-imports -- This Next config uses CommonJS.
const { withObservabilityNextConfig } = require("@school/observability/next-config");

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@school/auth", "@school/convex", "@school/observability", "@school/shared"],
};

module.exports = withObservabilityNextConfig(nextConfig, { app: "apply" });
