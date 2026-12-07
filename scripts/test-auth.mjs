// Proves R3: every page and API route needs a session except the public list,
// logout clears the cookie, and /api/fs is gone. Run after `npm run build`, with
// the Dolt fixture from `.research/self-host-fixture.sh`:
//   node scripts/test-auth.mjs redirect   # S1: pages redirect to /login
//   node scripts/test-auth.mjs api        # S2: API routes answer 401
//   node scripts/test-auth.mjs logout     # S3: logout clears the cookie
//   node scripts/test-auth.mjs fs         # S4: /api/fs returns 404
//   node scripts/test-auth.mjs login      # extra: password and rate limiting
//   node scripts/test-auth.mjs proxy      # extra: the trusted proxy headers
// Override the fixture with BDS_TEST_DOLT_HOST, BDS_TEST_DOLT_PORT,
// BDS_TEST_DOLT_USER and BDS_TEST_DOLT_PASSWORD.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nextBin = path.join(repo, "node_modules", "next", "dist", "bin", "next");

const mode = process.argv[2] ?? "redirect";
assert.ok(
  ["redirect", "api", "logout", "fs", "login", "proxy"].includes(mode),
  `Unknown argument "${mode}": use redirect, api, logout, fs, login or proxy`,
);

const PASSWORD = "auth-test-password";
const SESSION_SECRET = "auth-test-session-secret";
const PROXY_SECRET = "auth-test-proxy-secret";
const authEnv =
  mode === "proxy"
    ? { BDS_AUTH_MODE: "proxy", BDS_PROXY_SECRET: PROXY_SECRET }
    : {
        BDS_AUTH_MODE: "password",
        BDS_AUTH_PASSWORD: PASSWORD,
        BDS_SESSION_SECRET: SESSION_SECRET,
      };

const fixture = {
  host: process.env.BDS_TEST_DOLT_HOST ?? "127.0.0.1",
  port: Number(process.env.BDS_TEST_DOLT_PORT ?? "13307"),
  user: process.env.BDS_TEST_DOLT_USER ?? "root",
  password: process.env.BDS_TEST_DOLT_PASSWORD ?? "",
};

let db;
try {
  db = await mysql.createConnection({ ...fixture, connectTimeout: 3000 });
  await db.query("SHOW DATABASES");
} catch (error) {
  console.error(`Cannot reach the Dolt fixture at ${fixture.host}:${fixture.port} as "${fixture.user}".`);
  console.error("Start it with: bash .research/self-host-fixture.sh");
  console.error(`Server said: ${error.message}`);
  process.exit(1);
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bds-auth-data-"));
const configHome = fs.mkdtempSync(path.join(os.tmpdir(), "bds-auth-config-"));

async function freePort() {
  for (;;) {
    const port = await new Promise((resolve, reject) => {
      const server = net.createServer();
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        server.close(() => resolve(address.port));
      });
      server.on("error", reject);
    });
    if (port !== 3000) return port;
  }
}

const port = await freePort();
const base = `http://127.0.0.1:${port}`;

const child = spawn(
  process.execPath,
  [nextBin, "start", repo, "-p", String(port), "-H", "127.0.0.1"],
  {
    cwd: repo,
    env: {
      ...process.env,
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      BDS_DOLT_HOST: fixture.host,
      BDS_DOLT_PORT: String(fixture.port),
      BDS_DOLT_USER: fixture.user,
      BEADS_DOLT_PASSWORD: fixture.password,
      BDS_DATA_DIR: dataDir,
      BDS_ACTOR: "auth-test",
      BEADS_ACTOR: "auth-test",
      ...authEnv,
      XDG_CONFIG_HOME: configHome,
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);

let serverLog = "";
child.stdout.on("data", (chunk) => (serverLog += chunk));
child.stderr.on("data", (chunk) => (serverLog += chunk));
const exited = new Promise((resolve) => {
  child.once("exit", (code, signal) => resolve({ code, signal }));
});

async function send(
  method,
  pathname,
  { body, cookie, redirect = "follow", headers: extraHeaders } = {},
) {
  const headers = { ...(extraHeaders ?? {}) };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + pathname, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect,
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return {
    status: res.status,
    headers: res.headers,
    text,
    json,
    setCookies: res.headers.getSetCookie(),
  };
}

function sessionCookie(response) {
  for (const header of response.setCookies) {
    const [pair] = header.split(";");
    if (pair.startsWith("bds_session=")) return pair;
  }
  return null;
}

async function login(password = PASSWORD, next) {
  const response = await send("POST", "/api/auth/login", {
    body: next === undefined ? { password } : { password, next },
  });
  return { response, cookie: sessionCookie(response) };
}

function applySetCookie(jar, header) {
  const [pair] = header.split(";");
  const eq = pair.indexOf("=");
  if (eq === -1) return;
  const name = pair.slice(0, eq).trim();
  const value = pair.slice(eq + 1).trim();
  if (value === "" || /max-age=0\b/i.test(header)) jar.delete(name);
  else jar.set(name, value);
}

async function waitForServer() {
  let last = "no response";
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`next start exited early (${child.exitCode})\n${serverLog.slice(-3000)}`);
    }
    try {
      const res = await send("GET", "/login");
      if (res.status === 200) return;
      last = `${res.status} ${res.text.slice(0, 200)}`;
    } catch (error) {
      last = error.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`server did not become ready: ${last}\n${serverLog.slice(-3000)}`);
}

function assertUnauthenticated(response, label) {
  assert.equal(response.status, 401, `${label}: ${response.text}`);
  assert.equal(response.json?.code, "unauthenticated", `${label} names the code`);
}

try {
  await waitForServer();

  if (mode === "redirect") {
    // S1: an unauthenticated page redirects to /login with the path to return to.
    const project = await send("GET", "/p/alpha", { redirect: "manual" });
    assert.equal(project.status, 302, "a project page redirects");
    const projectTarget = new URL(project.headers.get("location"), base);
    assert.equal(projectTarget.pathname, "/login");
    assert.equal(projectTarget.searchParams.get("next"), "/p/alpha");

    const home = await send("GET", "/", { redirect: "manual" });
    assert.equal(home.status, 302, "the home page redirects");
    assert.equal(new URL(home.headers.get("location"), base).searchParams.get("next"), "/");

    // The login page and static assets are public.
    assert.equal((await send("GET", "/login")).status, 200, "the login page is public");
    assert.equal((await send("GET", "/icons/icon-192.png")).status, 200, "icons are public");

    // With a session the same page is served.
    const { response: signedIn, cookie } = await login();
    assert.equal(signedIn.status, 200, "login succeeds");
    assert.ok(cookie, "login sets bds_session");
    const page = await send("GET", "/p/alpha", { cookie, redirect: "manual" });
    assert.equal(page.status, 200, "the page loads with a session");
    console.log("PASS auth redirect: pages redirect to /login; the session admits them");
  }

  if (mode === "api") {
    // S2: an unauthenticated API request is refused with a stable code.
    for (const [method, pathname] of [
      ["GET", "/api/projects"],
      ["GET", "/api/p/alpha/beads"],
      ["GET", "/api/home"],
      ["POST", "/api/config"],
    ]) {
      const response = await send(method, pathname, {
        body: method === "POST" ? {} : undefined,
      });
      assertUnauthenticated(response, `${method} ${pathname}`);
    }
    assertUnauthenticated(
      await send("GET", "/api/auth/session"),
      "GET /api/auth/session",
    );

    // The login and logout endpoints themselves are public.
    assert.equal(
      (await send("POST", "/api/auth/logout")).status,
      200,
      "logout is reachable without a session",
    );
    console.log("PASS auth api: protected API routes return 401 unauthenticated");
  }

  if (mode === "logout") {
    // S3: logout clears the cookie, and the next request is unauthenticated.
    const jar = new Map();
    const jarSend = async (method, pathname, body) => {
      const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
      const response = await send(method, pathname, {
        body,
        cookie: cookie || undefined,
      });
      for (const header of response.setCookies) applySetCookie(jar, header);
      return response;
    };

    const signedIn = await jarSend("POST", "/api/auth/login", { password: PASSWORD });
    assert.equal(signedIn.status, 200, signedIn.text);
    assert.ok(jar.get("bds_session"), "login put bds_session in the cookie jar");
    assert.equal((await jarSend("GET", "/api/projects")).status, 200, "the session works");

    const signedOut = await jarSend("POST", "/api/auth/logout");
    assert.equal(signedOut.status, 200, signedOut.text);
    assert.equal(jar.has("bds_session"), false, "logout cleared bds_session");
    const clearHeader = signedOut.setCookies.find((header) => header.startsWith("bds_session=")) ?? "";
    assert.match(clearHeader, /max-age=0/i, "logout expires the cookie");

    assertUnauthenticated(await jarSend("GET", "/api/projects"), "API after logout");
    const page = await send("GET", "/p/alpha", { redirect: "manual" });
    assert.equal(page.status, 302, "a page after logout redirects");
    console.log("PASS auth logout: the cleared cookie no longer authenticates");
  }

  if (mode === "fs") {
    // S4: the filesystem browser is gone. Unauthenticated it is refused like any
    // API route; with a session the route itself no longer exists.
    assertUnauthenticated(await send("GET", "/api/fs"), "GET /api/fs without a session");
    const { response: signedIn, cookie } = await login();
    assert.equal(signedIn.status, 200, signedIn.text);
    const gone = await send("GET", "/api/fs", { cookie });
    assert.equal(gone.status, 404, `GET /api/fs is gone: ${gone.status} ${gone.text}`);
    assert.equal(gone.json?.entries, undefined, "no directory listing is returned");
    console.log("PASS auth fs: /api/fs returns 404, including when signed in");
  }

  if (mode === "proxy") {
    // Proxy mode trusts X-Forwarded-User only behind the shared secret.
    assertUnauthenticated(
      await send("GET", "/api/projects"),
      "proxy mode without headers",
    );
    const page = await send("GET", "/p/alpha", { redirect: "manual" });
    assert.equal(page.status, 302, "proxy mode redirects an anonymous page");

    assertUnauthenticated(
      await send("GET", "/api/projects", {
        headers: {
          "X-BDS-Proxy-Secret": "wrong",
          "X-Forwarded-User": "operator",
        },
      }),
      "proxy mode with a wrong secret",
    );
    assertUnauthenticated(
      await send("GET", "/api/projects", {
        headers: { "X-BDS-Proxy-Secret": PROXY_SECRET },
      }),
      "proxy mode without a user",
    );

    const trusted = {
      "X-BDS-Proxy-Secret": PROXY_SECRET,
      "X-Forwarded-User": "operator",
    };
    const projects = await send("GET", "/api/projects", { headers: trusted });
    assert.equal(projects.status, 200, projects.text);
    const session = await send("GET", "/api/auth/session", { headers: trusted });
    assert.equal(session.status, 200, session.text);
    assert.equal(session.json?.actor, "operator");
    assert.equal(session.json?.mode, "proxy");
    console.log("PASS auth proxy: the trusted secret admits the forwarded user");
  }

  if (mode === "login") {
    // Password check and the global 5-per-15-minutes rate limit.
    const good = await login();
    assert.equal(good.response.status, 200, good.response.text);
    assert.ok(good.cookie, "a correct password signs in");
    assert.equal(good.response.json?.redirectTo, "/", "no next means home");

    const withNext = await login(PASSWORD, "/p/alpha");
    assert.equal(withNext.response.status, 200, withNext.response.text);
    assert.equal(withNext.response.json?.redirectTo, "/p/alpha", "next is honoured");

    const openRedirect = await login(PASSWORD, "//evil.example");
    assert.equal(openRedirect.response.json?.redirectTo, "/", "an off-site next is refused");
    const backslash = await login(PASSWORD, "/\\evil.example");
    assert.equal(backslash.response.json?.redirectTo, "/", "a backslash next is refused");

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const wrong = await login("wrong-password");
      assert.equal(wrong.response.status, 401, `attempt ${attempt} is refused`);
      assert.equal(wrong.response.json?.code, "invalid_credentials");
    }
    const limited = await login();
    assert.equal(limited.response.status, 429, "the sixth attempt is rate limited");
    assert.equal(limited.response.json?.code, "rate_limited");
    assert.equal(limited.cookie, null, "a rate-limited attempt sets no cookie");
    console.log("PASS auth login: password checked, next validated, 5 failures then 429");
  }
} catch (error) {
  console.error(serverLog.slice(-3000));
  throw error;
} finally {
  child.kill("SIGTERM");
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
  if (child.exitCode === null) child.kill("SIGKILL");
  await db.end();
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(configHome, { recursive: true, force: true });
}
