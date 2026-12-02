import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the Next.js dev badge clear of the chat composer controls.
  devIndicators: false,
  allowedDevOrigins: ["127.0.0.1"],
  // Self-contained server bundle for the npm package (the bin launcher runs
  // dist/server.js). Needed because /api/skills is a server route.
  output: "standalone",
  // Pin the workspace root to this directory so a stray parent lockfile does
  // not shift the standalone output path.
  turbopack: {
    root: ".",
  },
  // dsh-genui's embed entry ships raw TypeScript + CSS modules; without this
  // Turbopack reports "Unknown module type" on its .ts/.module.css files.
  transpilePackages: ["@changfenhuang/dsh-genui"],
};

export default nextConfig;
