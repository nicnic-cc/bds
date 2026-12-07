// Proves R6: liveness ignores Dolt and readiness reports it.
//   node scripts/test-readiness.mjs health    — Dolt down, /api/healthz stays 200
//   node scripts/test-readiness.mjs dolt-down — Dolt down, /api/readyz is 503
//   node scripts/test-readiness.mjs dolt-up   — Dolt up, /api/readyz is 200
// Each mode starts the production server in password mode on a free port and
// calls both routes with no cookie, so a 401 would mean they were not public.
// Run after `npm run build`, with the Dolt fixture from
// `.research/self-host-fixture.sh`. Override it with BDS_TEST_DOLT_HOST,
// BDS_TEST_DOLT_PORT, BDS_TEST_DOLT_USER and BDS_TEST_DOLT_PASSWORD.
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

const mode = process.argv[2] ?? "health";
assert.ok(
  ["health", "dolt-down", "dolt-up"].includes(mode),
  `Unknown argument "${mode}": use health, dolt-down or dolt-up`,
);

const PASSWORD = "readiness-test-password";
const SESSION_SECRET = "readiness-test-session-secret";

const fixture = {
  host: process.env.BDS_TEST_DOLT_HOST ?? "127.0.0.1",
  port: Number(process.env.BDS_TEST_DOLT_PORT ?? "13307"),
  user: process.env.BDS_TEST_DOLT_USER ?? "root",
  password: process.env.BDS_TEST_DOLT_PASSWORD ?? "",
};

/** A port nothing listens on, for the Dolt-down modes. */
async function closedPort() {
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

if (mode === "dolt-up") {
  let probe;
  try {
    probe = await mysql.createConnection({
      host: fixture.host,
      port: fixture.port,
      user: fixture.user,
      password: fixture.password,
      connectTimeout: 3000,
    });
    await probe.query("SHOW DATABASES");
  } catch (error) {
    console.error(`Cannot reach the Dolt fixture at ${fixture.host}:${fixture.port} as "${fixture.user}".`);
    console.error("Start it with: bash .research/self-host-fixture.sh");
    console.error(`Server said: ${error.message}`);
    process.exit(1);
  } finally {
    await probe?.end();
  }
}

const doltHost = mode === "dolt-up" ? fixture.host : "127.0.0.1";
const doltPort = mode === "dolt-up" ? fixture.port : await closedPort();

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bds-readiness-data-"));
const configHome = fs.mkdtempSync(path.join(os.tmpdir(), "bds-readiness-config-"));
let port = await closedPort();
while (port === doltPort) port = await closedPort();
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
      BDS_DOLT_HOST: doltHost,
      BDS_DOLT_PORT: String(doltPort),
      BDS_DOLT_USER: fixture.user,
      BEADS_DOLT_PASSWORD: fixture.password,
      BDS_DATA_DIR: dataDir,
      BDS_ACTOR: "readiness-test",
      BDS_AUTH_MODE: "password",
      BDS_AUTH_PASSWORD: PASSWORD,
      BDS_SESSION_SECRET: SESSION_SECRET,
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

async function send(pathname) {
  const res = await fetch(base + pathname);
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: res.status, text, json };
}

async function waitForServer() {
  let last = "no response";
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`next start exited early (${child.exitCode})\n${serverLog.slice(-3000)}`);
    }
    try {
      const res = await send("/api/healthz");
      if (res.status === 200) return;
      last = `${res.status} ${res.text.slice(0, 200)}`;
    } catch (error) {
      last = error.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`server did not become ready: ${last}\n${serverLog.slice(-3000)}`);
}

async function stop() {
  if (child.exitCode === null) child.kill("SIGTERM");
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
  if (child.exitCode === null) child.kill("SIGKILL");
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(configHome, { recursive: true, force: true });
}

try {
  await waitForServer();

  // Password mode is active, so a protected route must refuse without a cookie.
  const guarded = await send("/api/projects");
  assert.equal(guarded.status, 401, `password mode must be active: ${guarded.text}`);

  const healthz = await send("/api/healthz");
  assert.equal(healthz.status, 200, `healthz must answer 200 without a session: ${healthz.text}`);
  assert.equal(healthz.json?.status, "ok", healthz.text);

  const readyz = await send("/api/readyz");

  if (mode === "dolt-up") {
    assert.equal(readyz.status, 200, `readyz must be 200 while Dolt answers: ${readyz.text}`);
    assert.equal(readyz.json?.checks?.dolt, "ok", readyz.text);
    assert.equal(readyz.json?.checks?.bd, "ok", readyz.text);
    console.log("PASS readiness dolt-up: readyz 200 and healthz 200 without a session");
  } else {
    assert.equal(readyz.status, 503, `readyz must be 503 while Dolt is down: ${readyz.text}`);
    assert.equal(readyz.json?.checks?.dolt, "unavailable", readyz.text);
    if (mode === "dolt-down") {
      console.log("PASS readiness dolt-down: readyz 503 while Dolt is down, no session needed");
    } else {
      console.log("PASS liveness health: healthz 200 while Dolt is down and readyz refuses");
    }
  }
} finally {
  await stop();
}
