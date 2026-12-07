/**
 * Database discovery. A project is a database on the configured Dolt server, and
 * a database is a project only when its `metadata` table carries `_project_id`.
 *
 * This module deliberately has no imports: scripts/test-dolt-discovery.mjs loads
 * it through Node's type stripping, and "server-only" would throw there.
 */

export interface Project {
  /** Database name, also the URL id. */
  id: string;
  /** Display name; equal to id until a different name is supported. */
  name: string;
  /** The beads `_project_id` from the database metadata table. */
  projectId: string;
  healthy: boolean;
}

export interface ProjectSource {
  listDatabases(): Promise<string[]>;
  readProjectId(database: string): Promise<string | null>;
}

/** The subset of the runtime settings that decide which databases to probe. */
export interface DiscoveryEnv {
  databases: string[] | null;
  excludeDatabases: string[];
}

/** Rows from any mysql2 query, structurally typed so this module stays import-free. */
export type QueryRows = (
  sql: string,
  params?: unknown[],
) => Promise<Record<string, unknown>[]>;

export class DoltUnavailableError extends Error {
  readonly code = "dolt_unavailable";

  constructor(cause?: unknown) {
    super("Dolt is unavailable", { cause });
    this.name = "DoltUnavailableError";
  }
}

const SYSTEM_DATABASES = new Set([
  "information_schema",
  "mysql",
  "performance_schema",
  "sys",
]);

// Url-safe and filesystem-safe, so a database name can be a route id and a
// workspace directory name without escaping.
const PROJECT_DATABASE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_NAME_LENGTH = 64;

export function isValidProjectDatabase(name: string): boolean {
  return name.length <= MAX_NAME_LENGTH && PROJECT_DATABASE_NAME.test(name);
}

function isDiscoverable(name: string, env: DiscoveryEnv): boolean {
  if (SYSTEM_DATABASES.has(name)) return false;
  if (env.excludeDatabases.includes(name)) return false;
  if (env.databases && !env.databases.includes(name)) return false;
  return isValidProjectDatabase(name);
}

/** System, denied, non-allowlisted and badly named databases, in that order. */
export function filterDatabases(
  names: string[],
  env: DiscoveryEnv,
): string[] {
  return names.filter((name) => isDiscoverable(name, env));
}

function quoteIdentifier(name: string): string {
  return `\`${name.replace(/`/g, "``")}\``;
}

export function doltSource(query: QueryRows): ProjectSource {
  return {
    async listDatabases() {
      const rows = await query("SHOW DATABASES");
      const names: string[] = [];
      for (const row of rows) {
        const name = row.Database ?? Object.values(row)[0];
        if (typeof name === "string") names.push(name);
      }
      return names;
    },

    async readProjectId(database: string) {
      const rows = await query(
        `SELECT value FROM ${quoteIdentifier(database)}.metadata WHERE \`key\` = ? LIMIT 1`,
        ["_project_id"],
      );
      const value = rows[0]?.value;
      return typeof value === "string" && value.trim() ? value.trim() : null;
    },
  };
}

/**
 * Probe every candidate database for `_project_id`. A database without the row,
 * or whose probe fails, is skipped rather than failing the whole list. A failed
 * `SHOW DATABASES` is a connection failure and becomes DoltUnavailableError.
 */
export async function discoverProjects(
  source: ProjectSource,
  env: DiscoveryEnv,
  log: (message: string) => void = console.warn,
): Promise<Project[]> {
  let names: string[];
  try {
    names = await source.listDatabases();
  } catch (error) {
    throw new DoltUnavailableError(error);
  }

  const accepted = new Set(filterDatabases(names, env));
  const logged = new Set<string>();
  const projects: Project[] = [];

  for (const database of names) {
    // A database the filters excluded (system schema, allowlist miss) is not a
    // failure. Logging each one on every discovery refresh buries the ones that
    // are: a candidate with no readable `_project_id`.
    if (!accepted.has(database)) continue;
    try {
      const projectId = await source.readProjectId(database);
      if (!projectId) {
        if (!logged.has(database)) {
          logged.add(database);
          log(`[projects] ${database}: no _project_id in metadata`);
        }
        continue;
      }
      projects.push({ id: database, name: database, projectId, healthy: true });
    } catch (error) {
      if (!logged.has(database)) {
        logged.add(database);
        log(`[projects] ${database}: ${(error as Error).message}`);
      }
    }
  }

  projects.sort((a, b) => a.id.localeCompare(b.id));
  return projects;
}
