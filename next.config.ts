import type { NextConfig } from "next";
import { securityHeaders } from "./src/lib/security-headers";

const headers = securityHeaders({
  isDev: process.env.NODE_ENV === "development",
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  reportOnly: process.env.CSP_REPORT_ONLY === "true",
  upgradeInsecureRequests: process.env.VERCEL === "1",
});

const nextConfig: NextConfig = {
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  // exceljs relies on Node streams and zip libraries: load it with Node's require on the server
  // instead of bundling it (it is only used by the report export route).
  serverExternalPackages: ["exceljs"],
  partialPrefetching: true,
  poweredByHeader: false,
  images: {
    unoptimized: true,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [{ source: "/:path*", headers }];
  },
};

export default nextConfig;
