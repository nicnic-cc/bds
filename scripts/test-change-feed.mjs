// Proves R5/S2: a bead status change recorded in Dolt's events table appears in
// the activity feed. Run after `npm run build`, with the Dolt fixture from
// `.research/self-host-fixture.sh`:
//   node scripts/test-change-feed.mjs activity
// Bead .6 adds a "board" mode for S1. Override the fixture with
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
if (mode !== "activity") {
  console.error(
    `Unknown mode "${mode}". Use "activity". (bead .6 adds "board")`,
  );
  process.exit(1);
}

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

try {
  await waitForServer();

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
