import type { NextConfig } from "next";

const localBuildDirectory = process.env.TORCHCODE_FRONTEND_BUILD_DIR;
const skipVpsTypecheck = process.env.TORCHCODE_SKIP_VPS_TYPECHECK === "1";

const typescriptConfig = {
  ...(localBuildDirectory ? { tsconfigPath: `${localBuildDirectory}.tsconfig.json` } : {}),
  ...(skipVpsTypecheck ? { ignoreBuildErrors: true } : {}),
};

const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  skipTrailingSlashRedirect: true,
  experimental: {
    proxyTimeout: 600_000,
    proxyClientMaxBodySize: "32mb",
    optimizePackageImports: [
      "lucide-react",
      "motion",
      "@radix-ui/react-dropdown-menu",
      "@radix-ui/react-popover",
      "@radix-ui/react-select",
      "@radix-ui/react-slider",
      "@radix-ui/react-tooltip",
    ],
  },
  ...(localBuildDirectory ? { distDir: localBuildDirectory } : {}),
  ...(Object.keys(typescriptConfig).length ? { typescript: typescriptConfig } : {}),
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
  async rewrites() {
    const apiTarget = process.env.TORCHCODE_API_URL || "http://127.0.0.1:8000";
    return [
      { source: "/.well-known/:path*", destination: `${apiTarget}/.well-known/:path*` },
      { source: "/api/:path*", destination: `${apiTarget}/api/:path*` },
    ];
  },
};

export default nextConfig;
