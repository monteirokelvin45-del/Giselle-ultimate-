/** @type {import('next').NextConfig} */
const nextConfig = {
  // `npm run build` writes to .next-build so it can run while `npm run dev`
  // (.next) is serving — sharing one distDir corrupts the dev incremental cache.
  distDir: process.env.GISELLE_DIST_DIR || ".next",
  reactStrictMode: true,
  eslint: {
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
