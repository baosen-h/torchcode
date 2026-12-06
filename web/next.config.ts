import type { NextConfig } from "next";

const localBuildDirectory = process.env.TORCHCODE_FRONTEND_BUILD_DIR;

const nextConfig: NextConfig = {
  skipTrailingSlashRedirect: true,
  experimental: { proxyTimeout: 600_000, proxyClientMaxBodySize: "32mb" },
  ...(localBuildDirectory && {
    distDir: localBuildDirectory,
    typescript: { tsconfigPath: `${localBuildDirectory}.tsconfig.json` },
  }),
  async rewrites() {
    const apiTarget = process.env.TORCHCODE_API_URL || "http://127.0.0.1:8000";
    return [
      { source: "/.well-known/:path*", destination: `${apiTarget}/.well-known/:path*` },
      { source: "/api/:path*", destination: `${apiTarget}/api/:path*` },
    ];
  },
};

export default nextConfig;
