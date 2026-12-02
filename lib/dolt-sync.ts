import "server-only";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createConnection, type Connection, type RowDataPacket } from "mysql2/promise";
import { addProject, listProjects } from "./config";

/**
 * Dolt project provisioning. bd only sees a database through a `.beads` stub,
 * so without one every server-mode Dolt database stays invisible to the app.
 */

const DEFAULT_HOST = "host.docker.internal";
const DEFAULT_PORT = 3307;
const DEFAULT_USER = "root";
const DEFAULT_SYNC_SECONDS = 300;
const CONNECT_TIMEOUT_MS = 5000;
const SYSTEM_DATABASES = new Set([
  "information_schema",
  "mysql",
  "performance_schema",
  "sys",
]);

interface DoltSyncConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  projectsDir: string;
  intervalMs: number;
}

function positiveNumber(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Stubs sit beside the app config unless the deployment supplies a writable dir. */
function defaultProjectsDir(): string {
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(base, "bead-me-up-scotty", "dolt-projects");
}

function readConfig(): DoltSyncConfig | null {
  // The host variable is the on/off switch: local development leaves it unset.
  const hostEnv = process.env.SCOTTY_DOLT_HOST;
  if (hostEnv === undefined) return null;
  return {
    host: hostEnv || DEFAULT_HOST,
    port: positiveNumber(process.env.SCOTTY_DOLT_PORT, DEFAULT_PORT),
    user: process.env.SCOTTY_DOLT_USER || DEFAULT_USER,
    password:
      process.env.SCOTTY_DOLT_PASSWORD ??
      process.env.BEADS_DOLT_PASSWORD ??
      "",
    projectsDir: path.resolve(
      process.env.SCOTTY_PROJECTS_DIR || defaultProjectsDir(),
    ),
    intervalMs:
      positiveNumber(
        process.env.SCOTTY_SYNC_SECONDS,
        DEFAULT_SYNC_SECONDS,
      ) * 1000,
  };
}

function quoteIdentifier(name: string): string {
  return `\`${name.replace(/`/g, "``")}\``;
}

/** Database names are identifiers, not paths — keep the stub dir filesystem-safe. */
function stubDirName(database: string): string {
  return database.replace(/[^A-Za-z0-9._-]/g, "_") || "database";
}

async function listDatabases(connection: Connection): Promise<string[]> {
  const [rows] = await connection.query<RowDataPacket[]>("SHOW DATABASES");
  const names: string[] = [];
  for (const row of rows) {
    const name = row.Database ?? Object.values(row)[0];
    if (typeof name === "string" && !SYSTEM_DATABASES.has(name)) names.push(name);
  }
  return names;
}

async function readProjectId(
  connection: Connection,
  database: string,
): Promise<string | null> {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT value FROM ${quoteIdentifier(database)}.metadata WHERE \`key\` = ? LIMIT 1`,
    ["_project_id"],
  );
  const value: unknown = rows[0]?.value;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Write the bd stub for one database. metadata.json must carry the database's
 * own `_project_id`, or bd refuses the stub with PROJECT IDENTITY MISMATCH.
 * The port belongs in dolt-server.port: bd 1.3.4 deprecates the metadata field.
 */
function writeStub(
  config: DoltSyncConfig,
  database: string,
  projectId: string,
): string {
  const projectDir = path.join(config.projectsDir, stubDirName(database));
  const beadsDir = path.join(projectDir, ".beads");
  fs.mkdirSync(beadsDir, { recursive: true, mode: 0o700 });
  // mkdir's mode is masked by the umask, and bd warns on every command when
  // .beads is group/world accessible.
  fs.chmodSync(beadsDir, 0o700);

  const metadata = {
    database: "dolt",
    backend: "dolt",
    dolt_mode: "server",
    dolt_server_host: config.host,
    dolt_server_user: config.user,
    dolt_database: database,
    project_id: projectId,
  };
  fs.writeFileSync(
    path.join(beadsDir, "metadata.json"),
    `${JSON.stringify(metadata, null, 2)}\n`,
    { mode: 0o600 },
  );
  fs.writeFileSync(path.join(beadsDir, "dolt-server.port"), String(config.port), {
    mode: 0o600,
  });
  return projectDir;
}

/** Register a stub once; re-adding known projects would bump their lastOpened. */
function register(projectDir: string): boolean {
  if (listProjects().some((entry) => entry.path === projectDir)) return false;
  addProject(projectDir);
  return true;
}

async function syncOnce(config: DoltSyncConfig): Promise<void> {
  let connection: Connection | null = null;
  try {
    connection = await createConnection({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      connectTimeout: CONNECT_TIMEOUT_MS,
    });

    const added: string[] = [];
    for (const database of await listDatabases(connection)) {
      try {
        const projectId = await readProjectId(connection, database);
        if (!projectId) {
          console.warn(`[dolt-sync] ${database}: no _project_id in metadata`);
          continue;
        }
        if (register(writeStub(config, database, projectId))) {
          added.push(database);
        }
      } catch (error) {
        // A plain Dolt database with no beads metadata is not ours to touch.
        console.warn(
          `[dolt-sync] ${database}: ${(error as Error).message}`,
        );
      }
    }

    if (added.length) {
      console.log(
        `[dolt-sync] registered ${added.length} project(s): ${added.join(", ")}`,
      );
    }
  } catch (error) {
    // A Dolt outage must not take the app down; the next tick retries.
    console.warn(`[dolt-sync] sync failed: ${(error as Error).message}`);
  } finally {
    await connection?.end().catch(() => {});
  }
}

let started = false;

export function startDoltSync(): void {
  if (started) return;
  const config = readConfig();
  if (!config) return;
  started = true;
  console.log(
    `[dolt-sync] watching ${config.host}:${config.port} every ${config.intervalMs / 1000}s`,
  );
  void syncOnce(config);
  // Don't hold the process open in scripts and tests.
  setInterval(() => void syncOnce(config), config.intervalMs).unref();
}
