/**
 * Sessions, the password check and the proxy trust check. proxy.ts is the one
 * place that enforces them, so a route cannot forget to.
 *
 * Everything here fails closed: a missing secret, a malformed token or any
 * check error means "not authenticated". The module is import-free of server
 * state beyond node:crypto so the proxy (always the Node runtime) can use it.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { parseAuth, type AuthMode, type AuthSettings } from "./env";
import { log } from "./log";

export const SESSION_COOKIE = "bds_session";
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX = 5;

export interface SessionPayload {
  actor: string;
  issuedAt: number;
  expiresAt: number;
}

export interface Identity {
  actor: string;
  mode: AuthMode;
}

export function authConfig(): AuthSettings {
  return parseAuth(process.env);
}

export function operatorActor(): string {
  return process.env.BDS_ACTOR?.trim() || "me";
}

// ---- session token --------------------------------------------------------

function base64url(buffer: Buffer): string {
  return buffer.toString("base64url");
}

export function signSession(
  actor: string,
  secret: string,
  now = Date.now(),
): string {
  const payload: SessionPayload = {
    actor,
    issuedAt: now,
    expiresAt: now + SESSION_TTL_SECONDS * 1000,
  };
  const encoded = base64url(Buffer.from(JSON.stringify(payload), "utf8"));
  const signature = base64url(
    createHmac("sha256", secret).update(encoded).digest(),
  );
  return `${encoded}.${signature}`;
}

function isSessionPayload(value: unknown): value is SessionPayload {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.actor === "string" &&
    record.actor.length > 0 &&
    typeof record.issuedAt === "number" &&
    Number.isFinite(record.issuedAt) &&
    typeof record.expiresAt === "number" &&
    Number.isFinite(record.expiresAt)
  );
}

export function verifySession(
  token: string | null | undefined,
  secret: string,
  now = Date.now(),
): SessionPayload | null {
  if (!secret || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [encoded, signature] = parts;

  const expected = createHmac("sha256", secret).update(encoded).digest();
  let given: Buffer;
  try {
    given = Buffer.from(signature, "base64url");
  } catch {
    return null;
  }
  if (given.length !== expected.length) return null;
  if (!timingSafeEqual(given, expected)) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!isSessionPayload(payload)) return null;
  if (payload.expiresAt <= now) return null;
  return payload;
}

export function readCookie(
  header: string | null | undefined,
  name: string,
): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

// ---- password and rate limit ---------------------------------------------

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/** Fixed-length digests, so the comparison does not leak the password length. */
export function passwordMatches(given: string, expected: string): boolean {
  if (!expected) return false;
  return timingSafeEqual(digest(given), digest(expected));
}

let failures: number[] = [];

export function loginRateLimited(now = Date.now()): boolean {
  failures = failures.filter((at) => now - at < RATE_LIMIT_WINDOW_MS);
  return failures.length >= RATE_LIMIT_MAX;
}

export function recordLoginFailure(now = Date.now()): void {
  failures.push(now);
}

export function resetLoginFailures(): void {
  failures = [];
}

// ---- request identity -----------------------------------------------------

/** Constant-time on equal-length digests, so a wrong secret cannot be timed. */
function secretMatches(given: string, expected: string): boolean {
  if (!expected) return false;
  return timingSafeEqual(digest(given), digest(expected));
}

export function proxyActor(
  headers: Headers,
  secret: string,
): string | null {
  const given = headers.get("x-bds-proxy-secret");
  const user = headers.get("x-forwarded-user")?.trim();
  if (!given || !user) return null;
  return secretMatches(given, secret) ? user : null;
}

let warnedNoneRefused = false;

function noneModeAllowed(config: AuthSettings): boolean {
  if (config.allowInsecure) return true;
  if (!warnedNoneRefused) {
    warnedNoneRefused = true;
    log.error(
      "auth mode none requires BDS_ALLOW_INSECURE=1; refusing every request until it is set.",
    );
  }
  return false;
}

/** The signed-in actor for this request, or null when it is not authenticated. */
export function currentIdentity(headers: Headers): Identity | null {
  const config = authConfig();
  if (config.mode === "none") {
    return noneModeAllowed(config)
      ? { actor: operatorActor(), mode: "none" }
      : null;
  }
  if (config.mode === "proxy") {
    const actor = proxyActor(headers, config.proxySecret);
    return actor ? { actor, mode: "proxy" } : null;
  }
  const token = readCookie(headers.get("cookie"), SESSION_COOKIE);
  const payload = verifySession(token, config.sessionSecret);
  return payload ? { actor: payload.actor, mode: "password" } : null;
}

// ---- login helpers --------------------------------------------------------

/**
 * A `next` value is a same-site path. Anything that could leave the site (a
 * scheme, a protocol-relative `//`, or a backslash browsers read as `/`) is
 * replaced with the home page.
 */
export function safeNext(raw: string | null | undefined): string {
  if (typeof raw !== "string" || raw.length === 0) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/";
  if (raw.includes("\\")) return "/";
  // The URL parser strips tab, CR and LF, so "/\n/evil.com" resolves to
  // "//evil.com". Reject any control character before the browser sees it.
  if (/[\u0000-\u001f\u007f]/.test(raw)) return "/";
  // Belt and braces: resolve the same way a caller will. A sentinel origin
  // makes any result that leaves this site fall back to the home page.
  const base = "https://bds.invalid";
  if (new URL(raw, base).origin !== base) return "/";
  return raw;
}

export function cookieOptions(
  request: Request,
  config: AuthSettings,
): {
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
  path: string;
  maxAge: number;
} {
  let httpsRequest = false;
  try {
    httpsRequest = new URL(request.url).protocol === "https:";
  } catch {
    httpsRequest = false;
  }
  const forwarded = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    .trim()
    .toLowerCase();
  return {
    httpOnly: true,
    sameSite: "lax",
    secure:
      httpsRequest ||
      forwarded === "https" ||
      config.publicUrl.startsWith("https://"),
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  };
}

// ---- public paths ---------------------------------------------------------

const PUBLIC_EXACT = new Set([
  "/login",
  "/login/",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/healthz",
  "/api/readyz",
  "/manifest.webmanifest",
  "/favicon.ico",
  "/icon.svg",
  "/apple-icon.png",
]);

const PUBLIC_PREFIXES = ["/_next/", "/icons/", "/ios/"];

/** Assets and the login flow itself; every other path needs a session. */
export function isPublicPath(pathname: string): boolean {
  if (PUBLIC_EXACT.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}
