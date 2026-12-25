import type { NextConfig } from "next";

// Every page here is per-user and read live from Supabase, so the app stays on
// plain dynamic rendering instead of Cache Components.
const nextConfig: NextConfig = {
  experimental: {
    // Six PPE photos in one request. Vercel accepts at most 4.5 MB.
    serverActions: { bodySizeLimit: "4.5mb" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
    // face-api.js contains Node-only branches that never run in the browser.
    resolveAlias: {
      fs: { browser: "./src/lib/empty-module.ts" },
    },
  },
};

export default nextConfig;
