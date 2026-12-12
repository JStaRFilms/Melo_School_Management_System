// eslint-disable-next-line @typescript-eslint/no-require-imports -- This Next config uses CommonJS.
const { withObservabilityNextConfig } = require("@school/observability/next-config");

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@school/observability", "@school/ui"],
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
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
