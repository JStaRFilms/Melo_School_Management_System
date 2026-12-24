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

module.exports = withObservabilityNextConfig(nextConfig, { app: "platform" });
