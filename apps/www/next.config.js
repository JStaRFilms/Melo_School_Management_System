// eslint-disable-next-line @typescript-eslint/no-require-imports -- This Next config uses CommonJS.
const { withObservabilityNextConfig } = require("@school/observability/next-config");

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@school/observability", "@school/ui"],
  experimental: {
    optimizePackageImports: [
      "@school/shared",
      "@school/ui",
      "lucide-react",
      "@formkit/auto-animate",
    ],
  },
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
  },
  async headers() {
    const staticAssetHeaders = [
      {
        key: "Cache-Control",
        value: "public, max-age=86400, stale-while-revalidate=604800",
      },
    ];
    return [
      { source: "/media/:path*", headers: staticAssetHeaders },
      { source: "/feature-portraits/:path*", headers: staticAssetHeaders },
      { source: "/invoice-story/:path*", headers: staticAssetHeaders },
      { source: "/melo-brand/:path*", headers: staticAssetHeaders },
      {
        source: "/:file(melo-favicon\\.png|apple-icon\\.png|og-image\\.png|results-phone\\.webp|favicon\\.ico)",
        headers: staticAssetHeaders,
      },
    ];
  },
  async redirects() {
    return [
      { source: "/about", destination: "/features", permanent: true },
      { source: "/academics", destination: "/features", permanent: true },
      { source: "/admissions", destination: "/pricing", permanent: true },
      { source: "/fees", destination: "/pricing", permanent: true },
      { source: "/visit", destination: "/contact", permanent: true },
    ];
  },
};

module.exports = withObservabilityNextConfig(nextConfig, { app: "www" });
