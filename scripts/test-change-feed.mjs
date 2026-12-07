// Proves R5: live updates and activity come from the database.
//   node scripts/test-change-feed.mjs board    — an external bd write reaches the
//                                                board over SSE within one poll
//   node scripts/test-change-feed.mjs activity — a status change appears in the
//                                                activity feed
// Run after `npm run build`, with the Dolt fixture from
// `.research/self-host-fixture.sh`. Override the fixture with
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

const mode = process.argv[2] ?? "activity";
if (mode !== "activity" && mode !== "board") {
  console.error(`Unknown mode "${mode}". Use "board" or "activity".`);
  process.exit(1);
}

/** The board test sets BDS_POLL_SECONDS to this, then measures against it. */
const POLL_MS = 1000;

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

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bds-feed-data-"));
const configHome = fs.mkdtempSync(path.join(os.tmpdir(), "bds-feed-config-"));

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
      BDS_AUTH_MODE: "none",
      BDS_ALLOW_INSECURE: "1",
      BDS_ACTOR: "feed-test",
      BEADS_ACTOR: "feed-test",
      BDS_POLL_SECONDS: String(POLL_MS / 1000),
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

async function send(method, pathname) {
  const res = await fetch(base + pathname, { method });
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
      const res = await send("GET", "/api/projects");
      if (res.status === 200) return;
      last = `${res.status} ${res.text}`;
    } catch (error) {
      last = error.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`server did not become ready: ${last}\n${serverLog.slice(-3000)}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Reject when `promise` takes longer than `ms`, naming what we waited for. */
function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms waiting for ${label}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * A `.beads` descriptor for the alpha database, usable by a bd process outside
 * this app. This is the "separate bd process" side of the test.
 */
async function externalAlphaWorkspace() {
  const [rows] = await db.query(
    "SELECT value FROM `alpha`.metadata WHERE `key` = '_project_id' LIMIT 1",
  );
  const projectId = rows[0]?.value;
  assert.ok(typeof projectId === "string" && projectId, "alpha has a _project_id");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bds-feed-external-"));
  const beads = path.join(dir, ".beads");
  fs.mkdirSync(beads, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    path.join(beads, "metadata.json"),
    JSON.stringify(
      {
        database: "dolt",
        backend: "dolt",
        dolt_mode: "server",
        dolt_server_host: fixture.host,
        dolt_server_user: fixture.user,
        dolt_database: "alpha",
        project_id: projectId,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  fs.writeFileSync(path.join(beads, "dolt-server.port"), String(fixture.port), {
    mode: 0o600,
  });
  return dir;
}

function runBd(dir, args) {
  return new Promise((resolve, reject) => {
    const bd = spawn(process.env.BDS_BD_BIN || "bd", args, {
      cwd: dir,
      env: {
        ...process.env,
        BEADS_DOLT_PASSWORD: fixture.password,
        BEADS_ACTOR: "external-feed-test",
        BD_JSON_ENVELOPE: "1",
        BD_DOLT_AUTO_COMMIT: "on",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    bd.stdout.on("data", (chunk) => (stdout += chunk));
    bd.stderr.on("data", (chunk) => (stderr += chunk));
    bd.once("error", reject);
    bd.once("exit", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`bd ${args.join(" ")} exited ${code}\n${stderr.slice(-2000)}`));
    });
  });
}

/** Read the SSE stream, resolving `connected` once and `nextChange` per event. */
function readChangeStream(res) {
  assert.ok(res.body, "the stream has a body");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const waiters = [];
  let buffer = "";
  let connectedResolve;
  const connected = new Promise((resolve) => {
    connectedResolve = resolve;
  });

  const pump = (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        let split;
        while ((split = buffer.indexOf("\n\n")) !== -1) {
          const frame = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          if (frame.startsWith(": connected")) connectedResolve();
          if (frame.includes("event: change")) {
            const waiter = waiters.shift();
            if (waiter) waiter(Date.now());
          }
        }
      }
    } catch {
      // Aborted on teardown; nothing left to read.
    }
  })();

  return {
    connected,
    nextChange() {
      return new Promise((resolve) => waiters.push(resolve));
    },
    close() {
      void pump.catch(() => {});
      void reader.cancel().catch(() => {});
    },
  };
}

async function runActivity() {
  // The board maps titles to the ids the feed reports.
  const board = await send("GET", "/api/p/alpha/beads");
  assert.equal(board.status, 200, board.text);
  const closedBead = board.json.beads.find((bead) => bead.title === "Fixture bead two");
  const firstBead = board.json.beads.find((bead) => bead.title === "Fixture bead one");
  assert.ok(closedBead, "Fixture bead two is on the board");
  assert.ok(firstBead, "Fixture bead one is on the board");
  assert.equal(closedBead.status, "closed");

  // S2: the closed bead's status change is in the activity feed.
  const activity = await send("GET", "/api/p/alpha/activity");
  assert.equal(activity.status, 200, activity.text);
  const items = activity.json.items;

  const closedItem = items.find(
    (item) => item.issueId === closedBead.id && item.actionKind === "closed",
  );
  assert.ok(closedItem, "the closed bead's status change appears in the feed");
  assert.equal(closedItem.action, "closed");
  assert.equal(closedItem.title, "Fixture bead two");
  assert.equal(
    items.filter((item) => item.issueId === closedBead.id && item.actionKind === "closed").length,
    1,
    "the close is not duplicated by the bead-timestamp fallback",
  );

  // Creations come from the events table, comments still from the bead export.
  assert.equal(
    items.filter((item) => item.issueId === firstBead.id && item.actionKind === "created").length,
    1,
    "the created event is in the feed once",
  );
  assert.ok(
    items.some((item) => item.issueId === firstBead.id && item.actionKind === "commented"),
    "comments still come from the bead export",
  );

  console.log(`PASS change feed (${mode}): the closed bead's status change is in the activity feed`);
}

async function runBoard() {
  const streamRes = await fetch(`${base}/api/p/alpha/beads/stream`, {
    headers: { accept: "text/event-stream" },
    signal: streamAbort.signal,
  });
  assert.equal(streamRes.status, 200, `stream returned ${streamRes.status}`);
  const stream = readChangeStream(streamRes);
  externalStream = stream;

  await withTimeout(stream.connected, 5000, "the SSE stream to connect");
  // The first poll records a baseline fingerprint. Give it one interval so the
  // external write is compared against a real baseline, not the unknown state.
  await sleep(POLL_MS + 500);

  externalDir = await externalAlphaWorkspace();
  const title = `External feed bead ${Date.now()}`;
  const change = stream.nextChange();
  const created = await runBd(externalDir, [
    "create", title, "--type", "task", "--priority", "2", "--json",
  ]);
  const writtenAt = Date.now();

  const changedAt = await withTimeout(
    change,
    POLL_MS * 2 + 4000,
    `the change event for "${title}"`,
  );
  const elapsed = Math.max(0, changedAt - writtenAt);
  assert.ok(
    elapsed <= POLL_MS * 2,
    `the change event arrived ${elapsed}ms after the external write (one poll interval is ${POLL_MS}ms)`,
  );

  // S1: the write reached the board, not only the stream.
  let found;
  for (let attempt = 0; attempt < 20 && !found; attempt += 1) {
    const board = await send("GET", "/api/p/alpha/beads");
    assert.equal(board.status, 200, board.text);
    found = board.json.beads.find((bead) => bead.title === title);
    if (!found) await sleep(200);
  }
  assert.ok(found, "the externally written bead reached the board");

  // Best-effort: the fixture is shared, so do not leave the test bead behind.
  try {
    const parsed = JSON.parse(created);
    const id = parsed.id ?? parsed.data?.id;
    if (id) await runBd(externalDir, ["delete", id, "--force"]);
  } catch {
    // A leftover bead does not affect the proof or the other test.
  }

  console.log(
    `PASS change feed (board): an external bd write reached the board in ${elapsed}ms`,
  );
}

const streamAbort = new AbortController();
let externalStream;
let externalDir;

try {
  await waitForServer();
  if (mode === "board") await runBoard();
  else await runActivity();
} catch (error) {
  console.error(serverLog.slice(-3000));
  throw error;
} finally {
  streamAbort.abort();
  externalStream?.close();
  child.kill("SIGTERM");
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
  if (child.exitCode === null) child.kill("SIGKILL");
  await db.end();
  if (externalDir) fs.rmSync(externalDir, { recursive: true, force: true });
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(configHome, { recursive: true, force: true });
}
