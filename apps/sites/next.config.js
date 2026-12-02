// eslint-disable-next-line @typescript-eslint/no-require-imports -- This Next config uses CommonJS.
const { withObservabilityNextConfig } = require("@school/observability/next-config");

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@school/observability"],
  reactStrictMode: true,
  async headers() {
    return [{ source: "/:path*", headers: [{ key: "Cache-Control", value: "private, no-store" }] }];
  },
};

module.exports = withObservabilityNextConfig(nextConfig, { app: "sites" });
