// eslint-disable-next-line @typescript-eslint/no-require-imports -- This Next config uses CommonJS.
const { withObservabilityNextConfig } = require("@school/observability/next-config");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@school/observability", "@school/ui"],
  async headers() {
    return [{ source: "/:path*", headers: [{ key: "Cache-Control", value: "private, no-store" }] }];
  },
};

module.exports = withObservabilityNextConfig(nextConfig, { app: "sites" });
