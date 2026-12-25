// Proves the logging contract: a missing required variable names itself and
// exits 1 at boot, the boot summary reports bd/Dolt/data/auth/projects without a
// secret, and a 5xx answers a known client message while logging one [bds] error
// line with the stack. Run after `npm run build`, with the Dolt fixture from
// `.research/self-host-fixture.sh`:
//   node scripts/test-logging.mjs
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

const AUTH_PASSWORD = "logging-test-password-4f1c";
const SESSION_SECRET = "logging-test-session-secret-8a2d";
const PROXY_SECRET = "logging-test-proxy-secret-6b3e";

const fixture = {
  host: process.env.BDS_TEST_DOLT_HOST ?? "127.0.0.1",
  port: Number(process.env.BDS_TEST_DOLT_PORT ?? "13307"),
  user: process.env.BDS_TEST_DOLT_USER ?? "root",
  password: process.env.BDS_TEST_DOLT_PASSWORD ?? "",
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

async function waitFor(predicate, ms, label) {
  const started = Date.now();
  for (;;) {
    if (await predicate()) return;
    if (Date.now() - started > ms) throw new Error(`timed out waiting for ${label}`);
    await sleep(100);
  }
}

async function startApp(overrides = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bds-logging-data-"));
  const configHome = fs.mkdtempSync(path.join(os.tmpdir(), "bds-logging-config-"));
  const port = await freePort();
  const env = {
    ...process.env,
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    BDS_DOLT_HOST: fixture.host,
    BDS_DOLT_PORT: String(fixture.port),
    BDS_DOLT_USER: fixture.user,
    BEADS_DOLT_PASSWORD: fixture.password,
    BDS_DATA_DIR: dataDir,
    BDS_ACTOR: "logging-test",
    BEADS_ACTOR: "logging-test",
    XDG_CONFIG_HOME: configHome,
    ...overrides,
  };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key];
  }

  const child = spawn(
    process.execPath,
    [nextBin, "start", repo, "-p", String(port), "-H", "127.0.0.1"],
    { cwd: repo, env, stdio: ["ignore", "pipe", "pipe"] },
  );

  const app = {
    port,
    base: `http://127.0.0.1:${port}`,
    dataDir,
    configHome,
    child,
    stdout: "",
    stderr: "",
    get log() {
      return this.stdout + this.stderr;
    },
  };
  child.stdout.on("data", (chunk) => (app.stdout += chunk));
  child.stderr.on("data", (chunk) => (app.stderr += chunk));
  app.closed = new Promise((resolve) => {
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  return app;
}

async function stopApp(app) {
  if (app.child.exitCode === null) app.child.kill("SIGTERM");
  await Promise.race([app.closed, sleep(5000)]);
  if (app.child.exitCode === null) app.child.kill("SIGKILL");
  fs.rmSync(app.dataDir, { recursive: true, force: true });
  fs.rmSync(app.configHome, { recursive: true, force: true });
}

function assertNoSecrets(app) {
  for (const [name, value] of [
    ["BDS_AUTH_PASSWORD", AUTH_PASSWORD],
    ["BDS_SESSION_SECRET", SESSION_SECRET],
    ["BDS_PROXY_SECRET", PROXY_SECRET],
  ]) {
    assert.equal(app.log.includes(value), false, `${name} must not appear in a log line`);
  }
  if (fixture.password) {
    assert.equal(
      app.log.includes(fixture.password),
      false,
      "the Dolt password must not appear in a log line",
    );
  }
}

// Case 1: a required variable is absent, so boot names it and exits 1. This
// must not be swallowed by the workspace bootstrap catch.
async function checkMissingEnv() {
  const app = await startApp({ BDS_DOLT_HOST: undefined });
  const outcome = await Promise.race([
    app.closed,
    sleep(30000).then(() => {
      throw new Error("the app did not exit after a missing required variable");
    }),
  ]);
  const { code } = outcome;
  try {
    assert.equal(code, 1, `a missing BDS_DOLT_HOST must exit 1, not ${code}`);
    assert.match(
      app.stderr,
      /\[bds\] error Missing required environment variable: BDS_DOLT_HOST/,
      `stderr names the missing variable:\n${app.stderr.slice(-2000)}`,
    );
    console.log("PASS logging env: a missing variable is named and exits 1");
  } finally {
    assertNoSecrets(app);
    await stopApp(app);
  }
}

// Case 2: the boot summary reports what an operator needs and no secret.
async function checkBootSummary() {
  const app = await startApp({
    BDS_AUTH_MODE: "password",
    BDS_AUTH_PASSWORD: AUTH_PASSWORD,
    BDS_SESSION_SECRET: SESSION_SECRET,
    BDS_PROXY_SECRET: PROXY_SECRET,
  });
  try {
    await waitFor(
      () => /\[bds\] info boot /.test(app.stdout),
      30000,
      "the boot summary",
    );
    const summary = app.stdout
      .split("\n")
      .filter((line) => line.startsWith("[bds] info boot "))
      .join("\n");
    assert.match(summary, /\[bds\] info boot bd=(?!unavailable)\S+/, "the summary has the bd version");
    assert.ok(
      summary.includes(`dolt=${fixture.host}:${fixture.port}`),
      `the summary has the Dolt host and port:\n${summary}`,
    );
    assert.ok(
      summary.includes(`data=${app.dataDir}`),
      `the summary has the data directory:\n${summary}`,
    );
    assert.ok(summary.includes("auth=password"), `the summary has the auth mode:\n${summary}`);
    const projects = summary.match(/projects=(\d+)/);
    assert.ok(projects, `the summary has a numeric project count:\n${summary}`);
    assert.ok(Number(projects[1]) > 0, `the summary counted projects:\n${summary}`);
    assertNoSecrets(app);
    console.log(`PASS logging boot: ${summary.replace("[bds] info ", "")}`);
  } finally {
    await stopApp(app);
  }
}

// Case 3: an unreachable Dolt makes /api/projects answer 503 with the known
// message, while the server log carries one [bds] error line with the stack.
async function checkServerError() {
  const deadPort = await freePort();
  const app = await startApp({
    BDS_DOLT_HOST: "127.0.0.1",
    BDS_DOLT_PORT: String(deadPort),
    BDS_AUTH_MODE: "none",
    BDS_ALLOW_INSECURE: "1",
  });
  try {
    await waitFor(
      async () => {
        try {
          const res = await fetch(`${app.base}/api/config`, {
            signal: AbortSignal.timeout(1000),
          });
          await res.text();
          return res.status === 200;
        } catch {
          return false;
        }
      },
      30000,
      "the server",
    );

    const res = await fetch(`${app.base}/api/projects`);
    const body = await res.json();
    assert.equal(res.status, 503, `a dead Dolt returned ${res.status}: ${JSON.stringify(body)}`);
    assert.equal(body.code, "dolt_unavailable");
    assert.equal(body.error, "The Dolt server is unreachable.", "the client keeps the known message");

    await waitFor(
      () => app.stderr.includes("[bds] error"),
      5000,
      "the 5xx error log line",
    );
    const errorLines = app.stderr
      .split("\n")
      .filter((line) => line.startsWith("[bds] error"));
    assert.equal(errorLines.length, 1, `exactly one error line:\n${app.stderr.slice(-2000)}`);
    assert.match(
      app.stderr,
      /\[bds\] error request failed \(503\): DoltUnavailableError: Dolt is unavailable[\s\S]*?\n\s+at /,
      `the log line carries the stack:\n${app.stderr.slice(-2000)}`,
    );

    console.log("PASS logging 5xx: the client gets the known message and the log gets the stack");
  } finally {
    await stopApp(app);
  }
}

try {
  const probe = await mysql.createConnection({ ...fixture, connectTimeout: 3000 });
  await probe.query("SHOW DATABASES");
  await probe.end();
} catch (error) {
  console.error(`Cannot reach the Dolt fixture at ${fixture.host}:${fixture.port} as "${fixture.user}".`);
  console.error("Start it with: bash .research/self-host-fixture.sh");
  console.error(`Server said: ${error.message}`);
  process.exit(1);
}

await checkMissingEnv();
await checkBootSummary();
await checkServerError();
console.log("PASS logging: boot validation, boot summary and 5xx logging hold");
