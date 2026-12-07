// Proves R2: the board reads and writes beads through bd for every discovered
// database, and start-up needs no local project folder. Run after
// `npm run build`, with the Dolt fixture from `.research/self-host-fixture.sh`:
//   node scripts/test-dolt-board.mjs          # S1: the board loads
//   node scripts/test-dolt-board.mjs write    # S2: writes persist in Dolt
//   node scripts/test-dolt-board.mjs no-cwd   # S3: an empty working directory still loads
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

const mode = process.argv[2] ?? "load";
assert.ok(
  ["load", "write", "no-cwd"].includes(mode),
  `Unknown argument "${mode}": use no argument, "write" or "no-cwd"`,
);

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

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bds-board-data-"));
const configHome = fs.mkdtempSync(path.join(os.tmpdir(), "bds-board-config-"));
const emptyCwd = mode === "no-cwd" ? fs.mkdtempSync(path.join(os.tmpdir(), "bds-board-cwd-")) : null;
const launchCwd = emptyCwd ?? repo;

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
    cwd: launchCwd,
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
      BDS_ACTOR: "board-test",
      BEADS_ACTOR: "board-test",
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

async function send(method, pathname, body) {
  const res = await fetch(base + pathname, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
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

  // S1: discovery lists only beads databases, with their own identity.
  const projects = await send("GET", "/api/projects");
  assert.equal(projects.status, 200, projects.text);
  const ids = new Set(projects.json.projects.map((project) => project.id));
  for (const expected of ["alpha", "beta"]) {
    assert.ok(ids.has(expected), `${expected} is listed`);
  }
  for (const skipped of ["notbeads", "broken", "information_schema", "mysql", "performance_schema", "sys"]) {
    assert.ok(!ids.has(skipped), `${skipped} is not a project`);
  }
  for (const project of projects.json.projects) {
    assert.equal(project.name, project.id, "display name equals the database name");
    assert.ok(project.projectId, `${project.id} carries a _project_id`);
    assert.equal(project.healthy, true);
  }

  // Boot generated the descriptor bd runs from, with the doc's content and modes.
  const alphaProject = projects.json.projects.find((project) => project.id === "alpha");
  const descriptor = path.join(dataDir, "workspaces", "alpha", ".beads");
  const metadataPath = path.join(descriptor, "metadata.json");
  const portPath = path.join(descriptor, "dolt-server.port");
  for (let attempt = 0; attempt < 60 && !fs.existsSync(metadataPath); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(fs.existsSync(metadataPath), "boot wrote alpha's workspace descriptor");
  const metadata = JSON.parse(fs.readFileSync(metadataPath, "utf8"));
  assert.equal(metadata.dolt_database, "alpha");
  assert.equal(metadata.dolt_server_host, fixture.host);
  assert.equal(metadata.dolt_server_user, fixture.user);
  assert.equal(metadata.project_id, alphaProject.projectId);
  assert.equal(fs.readFileSync(portPath, "utf8"), String(fixture.port));
  assert.equal(fs.statSync(descriptor).mode & 0o777, 0o700);
  assert.equal(fs.statSync(metadataPath).mode & 0o777, 0o600);
  assert.equal(fs.statSync(portPath).mode & 0o777, 0o600);

  // S1: the board loads alpha's beads through bd, including comments and status.
  const alpha = await send("GET", "/api/p/alpha/beads");
  assert.equal(alpha.status, 200, alpha.text);
  const alphaBeads = alpha.json.beads;
  const first = alphaBeads.find((bead) => bead.title === "Fixture bead one");
  const second = alphaBeads.find((bead) => bead.title === "Fixture bead two");
  assert.ok(first, "Fixture bead one is on the board");
  assert.ok(second, "Fixture bead two is on the board");
  assert.equal(first.comments?.[0]?.text, "A fixture comment.", "comments come from the export");
  assert.equal(second.status, "closed");

  // S1: a second database is its own board.
  const beta = await send("GET", "/api/p/beta/beads");
  assert.equal(beta.status, 200, beta.text);
  assert.ok(
    beta.json.beads.some((bead) => bead.title === "Beta fixture bead"),
    "beta's bead is on beta's board",
  );

  // The dashboard's project list comes from the same discovery records.
  const home = await send("GET", "/api/home");
  assert.equal(home.status, 200, home.text);
  const homeAlpha = home.json.projects.find((project) => project.id === "alpha");
  assert.ok(homeAlpha, "the dashboard lists alpha from discovery");
  assert.equal(homeAlpha.name, "alpha");
  assert.equal(homeAlpha.projectId, alphaProject.projectId);
  assert.equal(homeAlpha.healthy, true);
  assert.equal(typeof homeAlpha.dueCount, "number");
  assert.equal(
    home.json.projects.some((project) => project.id === "notbeads"),
    false,
    "the dashboard lists only discovered databases",
  );

  // Doctor reports the Dolt identity bd actually talks to, not a folder.
  const doctor = await send("GET", "/api/p/alpha/doctor");
  assert.equal(doctor.status, 200, doctor.text);
  assert.equal(doctor.json.ok, true);
  assert.equal(doctor.json.database, "alpha");
  assert.equal(doctor.json.projectId, alphaProject.projectId);
  assert.equal(doctor.json.host, fixture.host);
  assert.equal(doctor.json.port, fixture.port);
  assert.match(doctor.json.version ?? "", /bd/i, "doctor reports the bd version");
  assert.ok(doctor.json.schemaVersion, "doctor reports the schema version");
  assert.equal(doctor.json.project?.name, "alpha");
  assert.equal(doctor.json.project?.path, undefined, "doctor reports no folder path");

  // The shim answers a discovered id without a descriptor path lookup crash, and
  // an unknown id is a clean 404 rather than a 500.
  const unknown = await send("GET", "/api/p/notbeads/beads");
  assert.equal(unknown.status, 404, unknown.text);
  assert.equal(unknown.json.code, "unknown_project");

  if (mode === "write") {
    // S2: a create lands in Dolt.
    const title = `Board write ${Date.now()}`;
    const created = await send("POST", "/api/p/alpha/beads", {
      title,
      issue_type: "task",
      priority: 2,
    });
    assert.equal(created.status, 201, created.text);
    const id = created.json.id;
    assert.ok(id, "create returned a bead id");
    const [createdRows] = await db.query("SELECT status FROM alpha.issues WHERE id = ?", [id]);
    assert.equal(createdRows[0]?.status, "open", "the new bead is committed to Dolt");

    // S2: a close lands in Dolt.
    const closed = await send("POST", `/api/p/alpha/beads/${encodeURIComponent(id)}/status`, {
      status: "closed",
      reason: "board write test",
    });
    assert.equal(closed.status, 200, closed.text);
    assert.equal(closed.json.status, "closed");
    const [closedRows] = await db.query("SELECT status FROM alpha.issues WHERE id = ?", [id]);
    assert.equal(closedRows[0]?.status, "closed", "the close is committed to Dolt");

    const board = await send("GET", "/api/p/alpha/beads");
    assert.ok(board.json.beads.some((bead) => bead.id === id && bead.status === "closed"));

    await send("DELETE", `/api/p/alpha/beads/${encodeURIComponent(id)}`);
  }

  if (mode === "no-cwd") {
    assert.equal(fs.existsSync(path.join(emptyCwd, ".beads")), false, "the launch directory has no project folder");
  }

  const verified =
    mode === "write"
      ? "creates and closes land in Dolt"
      : mode === "no-cwd"
        ? "the board loads from an empty working directory"
        : "the board reads alpha and beta through bd";
  console.log(`PASS dolt board (${mode}): ${verified}`);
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
  if (emptyCwd) fs.rmSync(emptyCwd, { recursive: true, force: true });
}
