import type { NextConfig } from "next";

const config: NextConfig = {
  distDir: process.env.TIDEDEAL_NEXT_DIST_DIR || ".next",
  async redirects() {
    return [{ source: "/v2", destination: "/demo", permanent: false }];
  },
  turbopack: {
    root: import.meta.dirname,
    // Anchor's browser bundle includes an unused Node-only wallet loader.
    resolveAlias: { fs: { browser: "./src/lib/browser-fs.ts" } },
  },
  devIndicators: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
