/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // TODO: remove once `npm run typecheck` is clean (known type errors in src/lib).
  typescript: {
    ignoreBuildErrors: true,
  },
};

module.exports = nextConfig;
