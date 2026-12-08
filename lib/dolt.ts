import "server-only";
import { createPool, type Pool } from "mysql2/promise";
import { parseEnv, type RuntimeEnv } from "./env";
import { log } from "./log";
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

function queryTimeoutMs(env: RuntimeEnv): number {
  return Math.max(1, Math.round(env.bdTimeoutSeconds * 1000));
}

/**
 * Run one query with a hard client-side timeout. mysql2's per-query `timeout`
 * caps only how long this process waits for the result. A stalled query can
 * still finish on the Dolt server. That is acceptable for a guard that stops a
 * hung Dolt connection from holding a request open forever.
 *
 * The connection is managed here, not by `pool.query`: the pool releases a
 * connection only on the query's `end` event, and a timeout fires `onResult`
 * without ever emitting `end`. Left to the pool, five timeouts check out every
 * connection and the next `getConnection` waits forever. A timed-out connection
 * is destroyed instead, so its slot returns immediately.
 */
export async function queryRows(
  sql: string,
  params: unknown[] = [],
  env: RuntimeEnv = parseEnv(),
): Promise<Record<string, unknown>[]> {
  const connection = await getDoltPool(env).getConnection();
  let destroyed = false;
  try {
    const [rows] = await connection.query(
      { sql, timeout: queryTimeoutMs(env) },
      params,
    );
    return rows as Record<string, unknown>[];
  } catch (err) {
    if ((err as { code?: string }).code === "PROTOCOL_SEQUENCE_TIMEOUT") {
      connection.destroy();
      destroyed = true;
    }
    throw err;
  } finally {
    if (!destroyed) connection.release();
  }
}

export async function listProjects(): Promise<Project[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.projects;

  const env = parseEnv();
  const source = doltSource((sql, params) => queryRows(sql, params, env));

  const projects = await discoverProjects(source, env.dolt, (message) =>
    log.warn(message),
  );
  cache = { at: Date.now(), projects };
  return projects;
}

export async function refreshProjects(): Promise<Project[]> {
  clearProjectsCache();
  return listProjects();
}
