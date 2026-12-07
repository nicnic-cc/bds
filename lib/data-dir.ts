/**
 * Paths and writes under BDS_DATA_DIR. Config, attachments and generated
 * workspaces live here so a container restart keeps user data.
 *
 * Import-free apart from Node builtins: scripts may load it through Node's
 * type stripping, which needs explicit extensions that TypeScript forbids.
 */
import fs from "node:fs";
import path from "node:path";

/** `BDS_DATA_DIR`, or the /data default the spec documents. */
export function dataDir(source: NodeJS.ProcessEnv = process.env): string {
  return source.BDS_DATA_DIR?.trim() || "/data";
}

export function attachmentsRoot(dir: string = dataDir()): string {
  return path.join(dir, "attachments");
}

/** One project's attachment tree: `<data>/attachments/<projectId>`. */
export function projectAttachmentsDir(
  projectId: string,
  dir: string = dataDir(),
): string {
  return path.join(attachmentsRoot(dir), projectId);
}

/**
 * Create (or tighten) the data directory. A mounted volume may refuse chmod,
 * which is fine as long as it is already writable.
 */
export function ensureDataDir(dir: string = dataDir()): string {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    /* the mount owner controls its mode; writes still work */
  }
  return dir;
}
