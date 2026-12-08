/**
 * Runtime settings. Everything is read from the environment on each call so the
 * container can change its configuration without a rebuild.
 *
 * This module deliberately has no imports: scripts/test-dolt-discovery.mjs loads
 * it through Node's type stripping, and "server-only" would throw there.
 */

export interface DoltSettings {
  host: string;
  port: number;
  user: string;
  password: string;
  tls: boolean;
  /** null means every database is a candidate. */
  databases: string[] | null;
  excludeDatabases: string[];
}

export type AuthMode = "password" | "proxy" | "none";

export interface AuthSettings {
  mode: AuthMode;
  /** Login password, password mode only. */
  password: string;
  /** Cookie signing secret, password mode only. */
  sessionSecret: string;
  /** Shared secret a trusted proxy sends, proxy mode only. */
  proxySecret: string;
  /** Public origin; https on it makes the session cookie Secure. */
  publicUrl: string;
  /** Development escape hatch for `BDS_AUTH_MODE=none`. */
  allowInsecure: boolean;
}

export interface RuntimeEnv {
  dolt: DoltSettings;
  dataDir: string;
  actor: string;
  auth: AuthSettings;
  /** Change-feed poll interval, already clamped. */
  pollSeconds: number;
  /** Hard timeout for one bd call or Dolt query, in seconds. */
  bdTimeoutSeconds: number;
}

export class EnvError extends Error {
  readonly code = "env_missing";
  readonly variable: string;

  constructor(variable: string, message?: string) {
    super(message ?? `Missing required environment variable: ${variable}`);
    this.name = "EnvError";
    this.variable = variable;
  }
}

const DEFAULT_PORT = 3307;
const DEFAULT_POLL_SECONDS = 3;
const MIN_POLL_SECONDS = 1;
const MAX_POLL_SECONDS = 30;
const DEFAULT_BD_TIMEOUT_SECONDS = 30;

function required(
  source: Record<string, string | undefined>,
  name: string,
): string {
  const value = source[name]?.trim();
  if (!value) throw new EnvError(name);
  return value;
}

function commaList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Absent keeps the default. Present but malformed fails boot, because silently
 * connecting to 3307 hides a typo and targets the wrong server.
 */
function port(value: string | undefined): number {
  const raw = value?.trim();
  if (!raw) return DEFAULT_PORT;
  if (!/^\d+$/.test(raw)) {
    throw new EnvError(
      "BDS_DOLT_PORT",
      `Invalid BDS_DOLT_PORT: "${raw}" is not a port number (1-65535).`,
    );
  }
  const parsed = Number(raw);
  if (parsed < 1 || parsed > 65535) {
    throw new EnvError(
      "BDS_DOLT_PORT",
      `Invalid BDS_DOLT_PORT: "${raw}" is outside 1-65535.`,
    );
  }
  return parsed;
}

function enabled(value: string | undefined): boolean {
  return value === "1" || value === "true";
}

/**
 * The change-feed interval. Absent or non-numeric input keeps the default;
 * a number outside the range is clamped, so `0` becomes one second.
 */
export function parsePollSeconds(
  source: Record<string, string | undefined> = process.env,
): number {
  const raw = source.BDS_POLL_SECONDS?.trim();
  if (!raw) return DEFAULT_POLL_SECONDS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_POLL_SECONDS;
  return Math.min(MAX_POLL_SECONDS, Math.max(MIN_POLL_SECONDS, parsed));
}

/**
 * The guard against a hung command. Absent, non-numeric or non-positive input
 * keeps the default, so a bad value never removes the bound.
 */
export function parseBdTimeoutSeconds(
  source: Record<string, string | undefined> = process.env,
): number {
  const raw = source.BDS_BD_TIMEOUT_SECONDS?.trim();
  if (!raw) return DEFAULT_BD_TIMEOUT_SECONDS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_BD_TIMEOUT_SECONDS;
}

const AUTH_MODES: ReadonlySet<string> = new Set(["password", "proxy", "none"]);

function authMode(value: string | undefined): AuthMode {
  const raw = (value ?? "password").trim().toLowerCase();
  return AUTH_MODES.has(raw) ? (raw as AuthMode) : "password";
}

export function parseAuth(
  source: Record<string, string | undefined> = process.env,
): AuthSettings {
  return {
    mode: authMode(source.BDS_AUTH_MODE),
    password: source.BDS_AUTH_PASSWORD ?? "",
    sessionSecret: source.BDS_SESSION_SECRET ?? "",
    proxySecret: source.BDS_PROXY_SECRET ?? "",
    publicUrl: source.BDS_PUBLIC_URL?.trim() ?? "",
    allowInsecure: enabled(source.BDS_ALLOW_INSECURE),
  };
}

let warnedInsecureNone = false;

/**
 * `BDS_AUTH_MODE=none` is a development escape hatch. Say so once, when the
 * process starts: instrumentation calls parseEnv at boot.
 */
function warnInsecureNone(auth: AuthSettings): void {
  if (auth.mode !== "none" || !auth.allowInsecure || warnedInsecureNone) return;
  warnedInsecureNone = true;
  console.warn(
    "[bds] warn auth mode none is enabled; every page and API route is open. Do not run this on a public network.",
  );
}

export function parseEnv(
  source: Record<string, string | undefined> = process.env,
): RuntimeEnv {
  const databases = commaList(source.BDS_DATABASES);
  const auth = parseAuth(source);
  warnInsecureNone(auth);
  return {
    dolt: {
      host: required(source, "BDS_DOLT_HOST"),
      port: port(source.BDS_DOLT_PORT),
      user: required(source, "BDS_DOLT_USER"),
      password: source.BEADS_DOLT_PASSWORD ?? "",
      tls: enabled(source.BDS_DOLT_TLS),
      databases: databases.length ? databases : null,
      excludeDatabases: commaList(source.BDS_EXCLUDE_DATABASES),
    },
    dataDir: source.BDS_DATA_DIR?.trim() || "/data",
    actor: source.BDS_ACTOR?.trim() || "me",
    auth,
    pollSeconds: parsePollSeconds(source),
    bdTimeoutSeconds: parseBdTimeoutSeconds(source),
  };
}
