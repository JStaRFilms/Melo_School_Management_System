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
  experimental: {
    optimizePackageImports: [
      "@school/shared",
      "@school/ui",
      "lucide-react",
      "@formkit/auto-animate",
    ],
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
  async headers() {
    return [
      {
        source: "/:file(melo-favicon\\.png|apple-icon\\.png|favicon\\.ico)",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400, stale-while-revalidate=604800",
          },
        ],
      },
    ];
  },
};

module.exports = withObservabilityNextConfig(nextConfig, { app: "admin" });
