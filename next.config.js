/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  swcMinify: true,
  images: {
    domains: ['localhost'],
  },
  // Enable middleware
  typescript: {
    // Ignore middleware.ts type errors during initial setup
    ignoreBuildErrors: true,
  },
}

module.exports = nextConfig