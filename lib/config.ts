import "server-only";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import type { TimeFormat } from "./beads-view";

/**
 * A resolved project: its generated workspace descriptor and the database id
 * used in URLs. Defined here rather than imported from lib/workspace so this
 * module stays loadable by Node's type stripping in scripts/test-actor-default.mjs
 * (Node needs explicit extensions on runtime imports; TypeScript forbids them).
 */
export interface ProjectDescriptor {
  id: string;
  name: string;
  path: string;
}

// Mirrors lib/projects.ts. Duplicated so this module has no runtime imports;
// it keeps the same filesystem- and URL-safe rule.
const PROJECT_DATABASE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_PROJECT_NAME = 64;

/**
 * Resolve a project id to its generated descriptor. Synchronous because the
 * page metadata and the board's other routes look a project up while rendering.
 * The descriptor exists once discovery has run at boot or on demand.
 */
export function getProject(projectId: string): ProjectDescriptor | undefined {
  if (projectId.length > MAX_PROJECT_NAME || !PROJECT_DATABASE_NAME.test(projectId)) {
    return undefined;
  }
  const dataDir = process.env.BDS_DATA_DIR?.trim() || "/data";
  const dir = path.join(dataDir, "workspaces", projectId);
  if (!fs.existsSync(path.join(dir, ".beads", "metadata.json"))) return undefined;
  return { id: projectId, name: projectId, path: dir };
}

/**
 * Local app config (NOT stored in beads). Lives as a small JSON file under
 * BDS_DATA_DIR. Holds the human actor used to stamp writes, the human allowlist
 * for origin detection, the poll interval, and board orders.
 */
export interface AppConfig {
  humanActor: string;
  humanAllowlist: string[];
  pollIntervalMs: number;
  /**
   * Manual board ordering, kept app-local (NOT in beads): projectId → columnId →
   * ordered bead ids. Lets users drag beads within a column to set work order.
   */
  orders: Record<string, Record<string, string[]>>;
  /** Archive behaviour: tag closed beads with `archiveLabel`, or hide the action. */
  archiveMode: "label" | "off";
  /** Label that marks a closed bead as archived. */
  archiveLabel: string;
  /** Show timestamps as relative ("3d ago") or absolute (2026-12-01 12:05:12). */
  timeFormat: TimeFormat;
  /**
   * True once the human actor was saved from Settings. Until then the actor
   * follows the computed default, even if an older version wrote it to disk.
   */
  humanActorChosen?: boolean;
}

export class ConfigError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.name = "ConfigError";
    this.code = code;
  }
}

/**
 * SCOTTY_READ_ONLY=1 (or "true") supplies the default for new browser sessions.
 * The session cookie overrides that default when the user changes the mode.
 * In the effective read-only mode, project writes are refused server-side and
 * editing controls are disabled. App settings remain available.
 */
export const VIEWER_MODE_COOKIE = "scotty-viewer-mode";

export function isReadOnly(request?: Request): boolean {
  // This is a browser preference, not an authorization boundary. A session
  // cookie lets one browser override the launch default without affecting others.
  const cookie = request?.headers.get("cookie")?.split(";").map((v) => v.trim())
    .find((v) => v.startsWith(`${VIEWER_MODE_COOKIE}=`))?.slice(VIEWER_MODE_COOKIE.length + 1);
  if (cookie === "read-only") return true;
  if (cookie === "editing") return false;
  const v = process.env.SCOTTY_READ_ONLY;
  return v === "1" || v === "true";
}

/**
 * Focus-view lane chips: SCOTTY_LANE_PREFIX names a label prefix (e.g. "ctx:")
 * whose values partition work into lanes/teams/areas. When set, the Focus view
 * offers one filter chip per lane label found on the visible beads. Unset →
 * no chips (the feature is invisible).
 */
export function lanePrefix(): string | null {
  return process.env.SCOTTY_LANE_PREFIX || null;
}

// Duplicated from lib/data-dir.ts on purpose: a runtime import would break
// scripts/test-actor-default.mjs, which loads this module through Node's type
// stripping (ESM needs an explicit .ts extension; TypeScript rejects it).
function configDir(): string {
  return process.env.BDS_DATA_DIR?.trim() || "/data";
}
function configFile(): string {
  return path.join(configDir(), "config.json");
}
function ensureConfigDir(): string {
  const dir = configDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    /* the mount owner controls its mode; writes still work */
  }
  return dir;
}

/**
 * Temp file then rename, so a crash cannot truncate the settings. Synchronous,
 * so the event loop already serializes saves and no mutex is needed.
 */
function writeConfigFile(value: Record<string, unknown>): void {
  ensureConfigDir();
  const file = configFile();
  const tmp = path.join(path.dirname(file), `.config.${process.pid}.tmp`);
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function osUserName(): string {
  try {
    return os.userInfo().username || "you";
  } catch {
    return "you";
  }
}

/** git's user.name as seen from the launch directory, or null without git or a name. */
function gitUserName(): string | null {
  try {
    const name = execFileSync("git", ["config", "--get", "user.name"], {
      cwd: process.cwd(),
      encoding: "utf8",
      timeout: 2000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return name || null;
  } catch {
    return null;
  }
}

function defaults(): AppConfig {
  // Same order as bd's own actor (`bd --help`, --actor): BEADS_ACTOR, then git
  // user.name, then the OS user. If bds stamped writes with the OS name
  // while `bd update --claim` used the git name, bd would refuse to let the UI
  // close beads the user claimed from the CLI.
  const humanActor =
    process.env.BDS_ACTOR?.trim() ||
    process.env.BEADS_ACTOR ||
    gitUserName() ||
    osUserName();
  return {
    humanActor,
    humanAllowlist: [humanActor],
    // Fallback refresh interval. The SSE change stream (see lib/change-feed)
    // drives fast updates; this interval only backstops a dropped stream.
    pollIntervalMs: 30000,
    orders: {},
    archiveMode: "label",
    archiveLabel: "archived",
    timeFormat: "relative",
  };
}

// ---- load / persist ------------------------------------------------------

let cached: AppConfig | null = null;

/**
 * Persist the config. Unknown keys stay so a newer version's settings are not
 * lost by an older one, but the retired project registry is dropped for good.
 */
function persist(cfg: AppConfig): void {
  cached = cfg;
  try {
    let base: Record<string, unknown> = {};
    try {
      base = JSON.parse(fs.readFileSync(configFile(), "utf8")) as Record<string, unknown>;
    } catch {
      base = {};
    }
    const next: Record<string, unknown> = { ...base, ...cfg };
    delete next.projects;
    delete next.repoPath;
    writeConfigFile(next);
  } catch {
    /* best-effort; config still applies for the session */
  }
}

/** Drop the retired project registry from an old config file on first read. */
function stripRegistry(onDisk: Record<string, unknown>): void {
  if (!("projects" in onDisk) && !("repoPath" in onDisk)) return;
  const cleaned = { ...onDisk };
  delete cleaned.projects;
  delete cleaned.repoPath;
  try {
    writeConfigFile(cleaned);
  } catch {
    /* best-effort; nothing reads the registry either way */
  }
}

export function getConfig(): AppConfig {
  if (cached) return cached;
  const d = defaults();

  let onDisk: Partial<AppConfig> | null = null;
  try {
    onDisk = JSON.parse(fs.readFileSync(configFile(), "utf8"));
  } catch {
    onDisk = null;
  }
  if (onDisk) stripRegistry(onDisk as Record<string, unknown>);

  // Before 0.3.1 the computed default (the OS user) was written to disk along
  // with the first project, so an unchosen OS username on disk is a stale
  // default rather than a preference. Replace it, and keep the new actor in the
  // allowlist so the user's own writes still render as human.
  const staleActor =
    !onDisk?.humanActorChosen && onDisk?.humanActor === osUserName() && d.humanActor !== onDisk.humanActor;
  const storedAllowlist = onDisk?.humanAllowlist && onDisk.humanAllowlist.length ? onDisk.humanAllowlist : null;
  const merged: AppConfig = {
    humanActor: staleActor ? d.humanActor : onDisk?.humanActor || d.humanActor,
    humanAllowlist: !storedAllowlist
      ? d.humanAllowlist
      : staleActor && !storedAllowlist.includes(d.humanActor)
        ? [...storedAllowlist, d.humanActor]
        : storedAllowlist,
    pollIntervalMs:
      typeof onDisk?.pollIntervalMs === "number" ? onDisk.pollIntervalMs : d.pollIntervalMs,
    orders:
      onDisk?.orders && typeof onDisk.orders === "object" && !Array.isArray(onDisk.orders)
        ? (onDisk.orders as Record<string, Record<string, string[]>>)
        : {},
    archiveMode: onDisk?.archiveMode === "off" ? "off" : d.archiveMode,
    archiveLabel:
      typeof onDisk?.archiveLabel === "string" && onDisk.archiveLabel.trim()
        ? onDisk.archiveLabel.trim()
        : d.archiveLabel,
    timeFormat: onDisk?.timeFormat === "absolute" ? "absolute" : d.timeFormat,
    humanActorChosen: onDisk?.humanActorChosen === true,
  };

  cached = merged;
  return cached;
}

/**
 * The actor every bd write runs as. The configured `BDS_ACTOR` owns the
 * database, so closing never guesses from the OS or git user or from bd's
 * assignee bookkeeping.
 */
export function closeActor(assignee?: string | null): string {
  // Kept in the signature because callers pass bd's assignee; ownership comes
  // from the one configured operator, never from that bookkeeping.
  void assignee;
  return getConfig().humanActor;
}

/** Update global settings (actor / allowlist / poll). */
export function saveConfig(
  patch: Partial<
    Pick<
      AppConfig,
      "humanActor" | "humanAllowlist" | "pollIntervalMs" | "archiveMode" | "archiveLabel" | "timeFormat"
    >
  >,
): AppConfig {
  const next = { ...getConfig(), ...patch };
  if (patch.humanActor !== undefined) next.humanActorChosen = true;
  persist(next);
  return next;
}

// ---- manual board ordering ------------------------------------------------

/** All saved column orders for a project: columnId → ordered bead ids. */
export function getColumnOrders(projectId: string): Record<string, string[]> {
  return getConfig().orders[projectId] ?? {};
}

/** Replace the saved order for one column of one project. */
export function setColumnOrder(
  projectId: string,
  columnId: string,
  ids: string[],
): Record<string, string[]> {
  const cfg = getConfig();
  const proj = { ...(cfg.orders[projectId] ?? {}) };
  proj[columnId] = ids;
  cfg.orders = { ...cfg.orders, [projectId]: proj };
  persist(cfg);
  return proj;
}
