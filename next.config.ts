import type { NextConfig } from "next";
import { execSync } from "node:child_process";

// Build metadata baked in at build time. BUILD_SHA = 7-char short hash. CI can
// override via the BUILD_SHA env var; it falls back to empty (the badge then
// hides) when git is unavailable.
function git(cmd: string): string {
  try {
    return execSync(cmd, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
}
const BUILD_SHA = process.env.BUILD_SHA || git("git rev-parse --short=7 HEAD");

// Next blocks dev assets from an origin other than localhost. A phone live try
// loads the dev server from the LAN address, so list it here (hostname only):
// SCOTTY_DEV_ORIGINS=192.168.50.31 npm run dev -- -H 0.0.0.0 -p 3000
const DEV_ORIGINS = (process.env.SCOTTY_DEV_ORIGINS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  allowedDevOrigins: DEV_ORIGINS,
  // Standalone output is opt-in (set in the Dockerfile builder stage): the
  // local launchers (npm start, scripts/serve.mjs, bin/bead-me-up-scotty.mjs)
  // all run `next start`, which does not support standalone output, and
  // package.json `files` ships `.next` — an unconditional standalone build
  // would pack .next/standalone/node_modules into every global install.
  ...(process.env.NEXT_STANDALONE ? { output: "standalone" as const } : {}),
  // Inlined into the bundle (client + server) so the build badge can read it.
  env: {
    NEXT_PUBLIC_BUILD_SHA: BUILD_SHA,
  },
  experimental: {
    agentUpgrade: "security",
  },
  logging: {
    // The board refetches /beads every few seconds (poll + SSE), which floods the
    // dev console. Suppress those high-frequency poll/stream request logs only —
    // every other request and all errors are still reported.
    incomingRequests: {
      ignore: [/\/api\/p\/[^/]+\/beads(\/stream)?(\?|$)/],
    },
  },
};

export default nextConfig;
