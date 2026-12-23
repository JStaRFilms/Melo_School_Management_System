// eslint-disable-next-line @typescript-eslint/no-require-imports -- This Next config uses CommonJS.
const { withObservabilityNextConfig } = require("@school/observability/next-config");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Emit the published tenant icon in the initial document head.
  htmlLimitedBots: /.*/,
  transpilePackages: ["@school/observability", "@school/ui"],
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
      { source: "/review/:path*", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
      { source: "/api/auth/:path*", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
      {
        source: "/:file(melo-favicon\\.png|apple-icon\\.png|og-image\\.png)",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
    ];
  },
};

module.exports = withObservabilityNextConfig(nextConfig, { app: "sites" });
