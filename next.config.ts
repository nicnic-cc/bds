import type { NextConfig } from "next";
import { execSync } from "node:child_process";

// No telemetry from this project, on any machine. Next creates its telemetry
// client after it loads this file, so `dev` and `build` both see the switch.
process.env.NEXT_TELEMETRY_DISABLED = "1";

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

const nextConfig: NextConfig = {
  // Standalone output is opt-in (set in the Dockerfile builder stage): plain
  // `next start` (npm start, scripts/serve.mjs) does not support standalone
  // output, so local runs keep the default.
  ...(process.env.NEXT_STANDALONE ? { output: "standalone" as const } : {}),
  // Inlined into the bundle (client + server) so the build badge can read it.
  env: {
    NEXT_PUBLIC_BUILD_SHA: BUILD_SHA,
  },
  experimental: {
    agentUpgrade: "security",
    // Next buffers requests for the proxy only up to 10 MB by default and
    // truncates anything larger. The attachment route caps a 10 MB image plus
    // framing at 11 MB and answers 400 itself, so let the body through intact.
    proxyClientMaxBodySize: "12mb",
  },
  // Dev requests through a reverse proxy carry the public hostname. Without an
  // entry here, Next blocks the HMR socket and the page never hydrates. Set
  // BDS_DEV_ORIGINS to a comma-separated list of the hosts you browse by.
  allowedDevOrigins: process.env.BDS_DEV_ORIGINS?.split(",")
    .map((host) => host.trim())
    .filter(Boolean) ?? [],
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
