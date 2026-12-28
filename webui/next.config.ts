import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the Next.js dev badge clear of the chat composer controls.
  devIndicators: false,
  allowedDevOrigins: ["127.0.0.1"],
  async headers() {
    return [{ source: "/subscriptions", headers: [{ key: "X-Frame-Options", value: "DENY" }] }];
  },
  async rewrites() {
    return {
      beforeFiles: [{
        source: "/be/api/codex/:route*",
        has: [{ type: "header", key: "x-jw-local", value: "1" }],
        destination: "/api/local-codex/:route*",
      }],
      afterFiles: [],
      fallback: [],
    };
  },
  // Self-contained server bundle for the npm package (the bin launcher runs
  // dist/server.js). Needed because /api/skills is a server route.
  output: "standalone",
  // Pin the workspace root to this directory so a stray parent lockfile does
  // not shift the standalone output path.
  turbopack: {
    root: ".",
  },
};

export default nextConfig;
