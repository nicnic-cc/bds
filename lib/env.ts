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

export interface RuntimeEnv {
  dolt: DoltSettings;
  dataDir: string;
  actor: string;
}

export class EnvError extends Error {
  readonly code = "env_missing";
  readonly variable: string;

  constructor(variable: string) {
    super(`Missing required environment variable: ${variable}`);
    this.name = "EnvError";
    this.variable = variable;
  }
}

const DEFAULT_PORT = 3307;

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

function port(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535
    ? parsed
    : DEFAULT_PORT;
}

function enabled(value: string | undefined): boolean {
  return value === "1" || value === "true";
}

export function parseEnv(
  source: Record<string, string | undefined> = process.env,
): RuntimeEnv {
  const databases = commaList(source.BDS_DATABASES);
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
  };
}
