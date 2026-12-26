import type { NextConfig } from "next";

// Every page here is per-user and read live from Supabase, so the app stays on
// plain dynamic rendering instead of Cache Components.
const nextConfig: NextConfig = {
  async headers() {
    // 7 MB of face-check files that phones keep after the first visit. To change
    // the models, put them in a new folder: phones never ask for these again.
    return [
      { source: "/models/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }, { key: "Content-Security-Policy", value: "default-src 'self'" }] },
    ];
  },
  experimental: {
    // Going back to a page opened in the last 30 seconds shows it at once. Saving
    // anything, or signing in or out, clears these. Open pages still refresh themselves.
    staleTimes: { dynamic: 30 },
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
