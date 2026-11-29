/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: [
    "@convex-dev/better-auth",
    "@school/auth",
    "@school/convex",
    "@school/shared",
    "@school/ui",
    "better-auth",
  ],
};

module.exports = nextConfig;
