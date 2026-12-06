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
    return [{
      source: "/api/:path*",
      destination: `${process.env.TORCHCODE_API_URL || "http://127.0.0.1:8000"}/api/:path*`,
    }];
  },
};

export default nextConfig;
