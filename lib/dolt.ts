import "server-only";
import { createPool, type Pool } from "mysql2/promise";
import { parseEnv, type RuntimeEnv } from "./env";
import { discoverProjects, doltSource, type Project } from "./projects";

/**
 * The one mysql2 pool for the configured Dolt server, plus the project list
 * discovered through it. Reads and writes all share this connection so the app
 * never opens a pool per request.
 *
 * Discovery runs a `SHOW DATABASES` and one metadata probe per candidate, so the
 * result is cached briefly. A failed connection throws DoltUnavailableError and
 * is never cached as an empty list.
 */

const CACHE_MS = 30_000;
const CONNECT_TIMEOUT_MS = 5_000;
const CONNECTION_LIMIT = 5;

let pool: Pool | null = null;
let poolKey: string | null = null;
let cache: { at: number; projects: Project[] } | null = null;

function connectionKey(env: RuntimeEnv): string {
  const { host, port, user, tls } = env.dolt;
  return [host, port, user, tls ? "tls" : "plain"].join("|");
}

export function getDoltPool(env: RuntimeEnv = parseEnv()): Pool {
  const key = connectionKey(env);
  if (pool && poolKey === key) return pool;

  pool = createPool({
    host: env.dolt.host,
    port: env.dolt.port,
    user: env.dolt.user,
    password: env.dolt.password,
    connectTimeout: CONNECT_TIMEOUT_MS,
    connectionLimit: CONNECTION_LIMIT,
    ...(env.dolt.tls ? { ssl: { rejectUnauthorized: true } } : {}),
  });
  poolKey = key;
  cache = null;
  return pool;
}

function clearProjectsCache(): void {
  cache = null;
}

export async function listProjects(): Promise<Project[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.projects;

  const env = parseEnv();
  const currentPool = getDoltPool(env);
  const source = doltSource(async (sql, params) => {
    const [rows] = await currentPool.query(sql, params);
    return rows as Record<string, unknown>[];
  });

  const projects = await discoverProjects(source, env.dolt);
  cache = { at: Date.now(), projects };
  return projects;
}

export async function refreshProjects(): Promise<Project[]> {
  clearProjectsCache();
  return listProjects();
}
