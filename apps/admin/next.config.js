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
  experimental: {
    serverActions: {
      // Tailscale CGNAT range (100.64.0.0/10) + tailnet DNS
      allowedOrigins: [
        "100.64.*",
        "*.ts.net",
        "localhost:3002",
        "127.0.0.1:3002",
      ],
    },
  },
};

module.exports = withObservabilityNextConfig(nextConfig, { app: "admin" });
