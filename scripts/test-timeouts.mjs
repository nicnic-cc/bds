// Proves the two hard bounds that keep a hung dependency from holding a request
// open.
//   1. bd: a fake bd that answers --version and sleeps on every other argument,
//      with BDS_BD_TIMEOUT_SECONDS=1, makes a bead read fail 503 bd_timeout in
//      about a second.
//   2. Dolt: a TCP listener that accepts and never answers makes discovery fail
//      with a bounded 503 dolt_unavailable instead of hanging.
//   3. bd errors: the fake bd fails with bd's JSON error envelope on stdout,
//      then on stderr, and the client gets bd's message and code both times.
//
// Run after `npm run build`, with the Dolt fixture from
// `.research/self-host-fixture.sh` (part 1 needs it). Override the fixture with
// BDS_TEST_DOLT_HOST, BDS_TEST_DOLT_PORT, BDS_TEST_DOLT_USER and
// BDS_TEST_DOLT_PASSWORD.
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

const BD_TIMEOUT_SECONDS = 1;
// Generous: the guard fires at 1s, but a loaded machine and Next's first-request
// loading still have to fit. A hang would take the fake's full 60s.
const BD_REQUEST_BOUND_MS = 6000;
// Discovery's own connectTimeout is 5s. Leave room for the handshake attempt and
// still catch a hang.
const DOLT_REQUEST_BOUND_MS = 15000;

const fixture = {
  host: process.env.BDS_TEST_DOLT_HOST ?? "127.0.0.1",
  port: Number(process.env.BDS_TEST_DOLT_PORT ?? "13307"),
  user: process.env.BDS_TEST_DOLT_USER ?? "root",
  password: process.env.BDS_TEST_DOLT_PASSWORD ?? "",
};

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

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "bds-timeouts-"));
const fakeBd = path.join(scratch, "fake-bd.mjs");
fs.writeFileSync(
  fakeBd,
  `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("bd 0.0.0-fake\\n");
  process.exit(0);
}
// bd 1.4.0 writes a --json error to stdout or stderr, by command, in this envelope.
const stream = process.env.FAKE_BD_ERROR;
if (stream === "stdout" || stream === "stderr") {
  process[stream].write(JSON.stringify({ schema_version: 1, data: { error: "fake bd failure", code: "fake_code" } }) + "\\n");
  process.exit(1);
}
// Far longer than any timeout under test: the app must kill this process.
setTimeout(() => {}, 60000);
`,
  { mode: 0o755 },
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Fetch inside the test's bound, so a missing guard fails instead of hanging. */
async function fetchWithin(url, ms, label) {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(ms) });
  } catch (error) {
    throw new Error(`${label} did not answer within ${ms}ms: ${error.message}`);
  }
}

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

async function startApp(extraEnv) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bds-timeouts-data-"));
  const configHome = fs.mkdtempSync(path.join(os.tmpdir(), "bds-timeouts-config-"));
  const port = await freePort();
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
        BDS_AUTH_MODE: "none",
        BDS_ALLOW_INSECURE: "1",
        BDS_ACTOR: "timeout-test",
        BDS_BD_BIN: fakeBd,
        BDS_BD_TIMEOUT_SECONDS: String(BD_TIMEOUT_SECONDS),
        XDG_CONFIG_HOME: configHome,
        ...extraEnv,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  const app = { port, base: `http://127.0.0.1:${port}`, child, dataDir, configHome, log: "" };
  child.stdout.on("data", (chunk) => (app.log += chunk));
  child.stderr.on("data", (chunk) => (app.log += chunk));
  app.exited = new Promise((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  return app;
}

async function stopApp(app) {
  app.child.kill("SIGTERM");
  await Promise.race([app.exited, sleep(5000)]);
  if (app.child.exitCode === null) app.child.kill("SIGKILL");
  fs.rmSync(app.dataDir, { recursive: true, force: true });
  fs.rmSync(app.configHome, { recursive: true, force: true });
}

/** Poll a route that does not touch the bound under test until it answers 200. */
async function waitForServer(app, pathname) {
  let last = "no response";
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (app.child.exitCode !== null) {
      throw new Error(`next start exited early (${app.child.exitCode})\n${app.log.slice(-3000)}`);
    }
    try {
      const res = await fetch(app.base + pathname);
      await res.text();
      if (res.status === 200) return;
      last = String(res.status);
    } catch (error) {
      last = error.message;
    }
    await sleep(500);
  }
  throw new Error(`server did not become ready: ${last}\n${app.log.slice(-3000)}`);
}

async function checkBdTimeout() {
  const app = await startApp({});
  try {
    await waitForServer(app, "/api/projects");

    const started = Date.now();
    const res = await fetchWithin(
      `${app.base}/api/p/alpha/beads`,
      BD_REQUEST_BOUND_MS,
      "a hung bd call",
    );
    const elapsed = Date.now() - started;
    const body = await res.json();

    assert.equal(res.status, 503, `a hung bd call returned ${res.status}: ${JSON.stringify(body)}`);
    assert.equal(body.code, "bd_timeout", `expected code bd_timeout, got ${JSON.stringify(body)}`);
    assert.ok(
      elapsed < BD_REQUEST_BOUND_MS,
      `a hung bd call answered after ${elapsed}ms, expected under ${BD_REQUEST_BOUND_MS}ms`,
    );
    assert.ok(
      elapsed >= BD_TIMEOUT_SECONDS * 1000 * 0.7,
      `the request answered in ${elapsed}ms, before the ${BD_TIMEOUT_SECONDS}s guard could fire`,
    );

    console.log(`PASS bd timeout: a hung bd call returned 503 bd_timeout in ${elapsed}ms`);
  } catch (error) {
    console.error(app.log.slice(-3000));
    throw error;
  } finally {
    await stopApp(app);
  }
}

async function checkDoltTimeout() {
  const sockets = new Set();
  const neverAnswers = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    // Accept the connection and stay silent: no MySQL handshake, no reply.
  });
  await new Promise((resolve, reject) => {
    neverAnswers.once("error", reject);
    neverAnswers.listen(0, "127.0.0.1", resolve);
  });
  const deadPort = neverAnswers.address().port;

  const app = await startApp({
    BDS_DOLT_HOST: "127.0.0.1",
    BDS_DOLT_PORT: String(deadPort),
    BDS_DOLT_USER: "root",
    BEADS_DOLT_PASSWORD: "",
  });
  try {
    await waitForServer(app, "/api/config");

    const started = Date.now();
    const res = await fetchWithin(
      `${app.base}/api/projects`,
      DOLT_REQUEST_BOUND_MS,
      "discovery against a server that never answers",
    );
    const elapsed = Date.now() - started;
    const body = await res.json();

    assert.equal(res.status, 503, `a dead Dolt returned ${res.status}: ${JSON.stringify(body)}`);
    assert.equal(
      body.code,
      "dolt_unavailable",
      `expected code dolt_unavailable, got ${JSON.stringify(body)}`,
    );
    assert.ok(
      elapsed < DOLT_REQUEST_BOUND_MS,
      `discovery took ${elapsed}ms against a server that never answers, expected under ${DOLT_REQUEST_BOUND_MS}ms`,
    );

    console.log(
      `PASS Dolt timeout: discovery failed with 503 dolt_unavailable in ${elapsed}ms against a server that never answers`,
    );
  } catch (error) {
    console.error(app.log.slice(-3000));
    throw error;
  } finally {
    await stopApp(app);
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => neverAnswers.close(resolve));
  }
}

async function checkBdErrors() {
  for (const stream of ["stdout", "stderr"]) {
    const app = await startApp({ FAKE_BD_ERROR: stream });
    try {
      await waitForServer(app, "/api/projects");
      const res = await fetchWithin(`${app.base}/api/p/alpha/beads`, BD_REQUEST_BOUND_MS, "a failing bd call");
      const body = await res.json();
      assert.equal(body.error, "fake bd failure", `bd error on ${stream}: got ${JSON.stringify(body)}`);
      assert.equal(body.code, "fake_code", `bd error on ${stream}: got ${JSON.stringify(body)}`);
      console.log(`PASS bd error on ${stream}: the client got bd's message and code`);
    } catch (error) {
      console.error(app.log.slice(-3000));
      throw error;
    } finally {
      await stopApp(app);
    }
  }
}

try {
  await checkBdTimeout();
  await checkDoltTimeout();
  await checkBdErrors();
  console.log("PASS timeouts: bd calls and Dolt queries are bounded, and bd errors reach the client");
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
