/**
 * Node-only server hardening (imported by instrumentation.ts under the Node
 * runtime). Top-level side effects install the handlers on import.
 *
 * The SSE change stream (app/api/p/[projectId]/beads/stream) writes to a
 * long-lived socket. When a browser tab closes or reloads mid-write, the
 * runtime's flush to that dead socket can throw EPIPE/ECONNRESET *asynchronously*
 * — outside our try/catch — surfacing as an uncaughtException that takes down the
 * whole dev server. That crash made in-flight requests (e.g. saving a bead edit)
 * appear to silently fail. These are normal network teardowns, not app bugs, so
 * swallow exactly those and let every other error crash as usual.
 */
import { closeAllSseStreams } from "./lib/sse-registry";
import { EnvError, parseEnv, type RuntimeEnv } from "./lib/env";
import { log } from "./lib/log";

/**
 * Check the required environment before anything else. A missing variable is a
 * deploy mistake, so name it and stop now instead of failing on the first
 * request. This must stay outside the workspace bootstrap catch, which is for a
 * Dolt outage and must not swallow a config error.
 */
let bootEnv: RuntimeEnv;
try {
  bootEnv = parseEnv();
} catch (error) {
  if (error instanceof EnvError) {
    // The message names the variable and says whether it is missing or holds a
    // bad value, so a malformed port does not read as an absent one.
    log.fatal(error.message);
    process.exit(1);
  }
  throw error;
}

/**
 * Rebuild the generated bd workspaces before the server serves traffic. A
 * missing Dolt server is not fatal here: the app still starts, and a later
 * request retries discovery. Readiness (the 503 gate) is a separate check.
 */
async function bootstrapWorkspaces(env: RuntimeEnv) {
  let version: string | null = null;
  let projectCount = "unknown";
  try {
    const [{ listProjects }, { rebuildDescriptors }, { bdVersion }] =
      await Promise.all([
        import("./lib/dolt"),
        import("./lib/workspace"),
        import("./lib/bd"),
      ]);
    version = await bdVersion();
    const projects = await listProjects();
    rebuildDescriptors(projects, env);
    projectCount = String(projects.length);
  } catch (error) {
    log.warn(`workspace bootstrap skipped: ${(error as Error).message}`);
  }
  log.info(
    `boot bd=${version ?? "unavailable"} dolt=${env.dolt.host}:${env.dolt.port} data=${env.dataDir} auth=${env.auth.mode} projects=${projectCount}`,
  );
}
void bootstrapWorkspaces(bootEnv);

/**
 * `next start` drains in-flight requests on SIGINT/SIGTERM before exiting, and
 * the SSE stream above never completes on its own — so with a browser tab open
 * the server would wait forever and Ctrl+C would appear to do nothing. Close
 * the streams so the drain can finish. We deliberately don't call
 * process.exit(): Next's own handler still owns the actual shutdown.
 */
let closing = false;
const closeStreams = (sig: string) => {
  if (closing) return;
  closing = true;
  const n = closeAllSseStreams();
  if (n > 0) log.info(`${sig}: closed ${n} open SSE stream(s)`);
};
process.on("SIGINT", () => closeStreams("SIGINT"));
process.on("SIGTERM", () => closeStreams("SIGTERM"));

const isBenignNetError = (e: unknown): boolean => {
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  return code === "EPIPE" || code === "ECONNRESET" || code === "ERR_STREAM_DESTROYED";
};

process.on("uncaughtException", (err) => {
  if (isBenignNetError(err)) {
    log.warn(`ignored benign network error: ${err.message}`);
    return;
  }
  // Not ours to swallow — re-throw to preserve Node's default crash behavior.
  throw err;
});

process.on("unhandledRejection", (reason) => {
  if (isBenignNetError(reason)) {
    log.warn("ignored benign network rejection");
    return;
  }
  throw reason;
});
