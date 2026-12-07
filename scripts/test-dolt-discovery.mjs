// Proves R1: the app lists each beads database on the configured Dolt server and
// skips anything that is not one. Run:
//   node scripts/test-dolt-discovery.mjs        # S1 and S2
//   node scripts/test-dolt-discovery.mjs skip   # S2 only
// Defaults to the fixture server from the bead brief; override with
// BDS_TEST_DOLT_HOST, BDS_TEST_DOLT_PORT, BDS_TEST_DOLT_USER,
// BDS_TEST_DOLT_PASSWORD.
import assert from "node:assert/strict";
import mysql from "mysql2/promise";
import { parseEnv } from "../lib/env.ts";
import {
  discoverProjects,
  doltSource,
  filterDatabases,
  isValidProjectDatabase,
} from "../lib/projects.ts";

// ── Pure assertions ─────────────────────────────────────────────────────────
for (const name of ["alpha", "my-project_1.2", "A9", "a".repeat(64)]) {
  assert.equal(isValidProjectDatabase(name), true, `${name} is a valid database name`);
}
for (const name of ["", "-alpha", ".alpha", "_alpha", "has space", "path/traversal", "a".repeat(65)]) {
  assert.equal(isValidProjectDatabase(name), false, `${name} is not a valid database name`);
}

const noLists = { databases: null, excludeDatabases: [] };
assert.deepEqual(
  filterDatabases(["alpha", "information_schema", "mysql", "performance_schema", "sys", "bad name"], noLists),
  ["alpha"],
  "system databases and unsafe names are filtered out",
);
assert.deepEqual(
  filterDatabases(["alpha", "beta", "notbeads"], { databases: ["alpha", "notbeads"], excludeDatabases: [] }),
  ["alpha", "notbeads"],
  "a configured allowlist keeps only its members",
);
assert.deepEqual(
  filterDatabases(["alpha", "beta"], { databases: null, excludeDatabases: ["beta"] }),
  ["alpha"],
  "the denylist removes entries",
);

const defaults = parseEnv({ BDS_DOLT_HOST: "dolt", BDS_DOLT_USER: "bds" });
assert.equal(defaults.dolt.host, "dolt");
assert.equal(defaults.dolt.port, 3307);
assert.equal(defaults.dolt.password, "");
assert.equal(defaults.dolt.tls, false);
assert.equal(defaults.dolt.databases, null);
assert.deepEqual(defaults.dolt.excludeDatabases, []);
assert.equal(defaults.dataDir, "/data");
assert.equal(defaults.actor, "me");

const custom = parseEnv({
  BDS_DOLT_HOST: "dolt",
  BDS_DOLT_PORT: "13307",
  BDS_DOLT_USER: "bds",
  BEADS_DOLT_PASSWORD: "secret",
  BDS_DOLT_TLS: "1",
  BDS_DATABASES: " alpha, beta ,",
  BDS_EXCLUDE_DATABASES: "gamma",
  BDS_DATA_DIR: "/srv/bds",
  BDS_ACTOR: "operator",
});
assert.equal(custom.dolt.port, 13307);
assert.equal(custom.dolt.password, "secret");
assert.equal(custom.dolt.tls, true);
assert.deepEqual(custom.dolt.databases, ["alpha", "beta"]);
assert.deepEqual(custom.dolt.excludeDatabases, ["gamma"]);
assert.equal(custom.dataDir, "/srv/bds");
assert.equal(custom.actor, "operator");

assert.throws(() => parseEnv({}), /BDS_DOLT_HOST/, "the host is required");
assert.throws(() => parseEnv({ BDS_DOLT_HOST: "dolt" }), /BDS_DOLT_USER/, "the user is required");

// ── Against the fixture Dolt server ─────────────────────────────────────────
const mode = process.argv[2];
assert.ok(mode === undefined || mode === "skip", `Unknown argument "${mode}": use no argument or "skip"`);

const host = process.env.BDS_TEST_DOLT_HOST ?? "127.0.0.1";
const port = Number(process.env.BDS_TEST_DOLT_PORT ?? "13307");
const user = process.env.BDS_TEST_DOLT_USER ?? "root";
const password = process.env.BDS_TEST_DOLT_PASSWORD ?? "";

let connection;
try {
  connection = await mysql.createConnection({ host, port, user, password, connectTimeout: 3000 });
  await connection.query("SHOW DATABASES");
} catch (error) {
  console.error(`Cannot reach the Dolt fixture at ${host}:${port} as "${user}".`);
  console.error("Start the fixture from the bead brief, or set BDS_TEST_DOLT_HOST, BDS_TEST_DOLT_PORT, BDS_TEST_DOLT_USER and BDS_TEST_DOLT_PASSWORD.");
  console.error(`Server said: ${error.message}`);
  process.exit(1);
}

const query = async (sql, params = []) => {
  const [rows] = await connection.query(sql, params);
  return rows;
};

let projects;
try {
  projects = await discoverProjects(
    doltSource(query),
    { databases: null, excludeDatabases: [] },
    () => {},
  );
} finally {
  await connection.end();
}

const ids = new Set(projects.map((project) => project.id));

// S2: a database without metadata._project_id, a database whose metadata probe
// fails, and the system schemas never appear.
for (const skipped of ["information_schema", "mysql", "performance_schema", "sys", "notbeads", "broken"]) {
  assert.equal(ids.has(skipped), false, `${skipped} must not be listed`);
}

if (mode === "skip") {
  console.log("PASS discovery skip: databases without _project_id or with a failed probe are excluded");
} else {
  // S1: both beads databases appear with their own identity.
  for (const expected of ["alpha", "beta"]) {
    assert.equal(ids.has(expected), true, `${expected} must be listed`);
  }
  const alpha = projects.find((project) => project.id === "alpha");
  const beta = projects.find((project) => project.id === "beta");
  assert.ok(alpha);
  assert.ok(beta);
  assert.equal(alpha.name, "alpha");
  assert.equal(alpha.healthy, true);
  assert.ok(alpha.projectId, "alpha carries a _project_id");
  assert.ok(beta.projectId, "beta carries a _project_id");
  assert.notEqual(alpha.projectId, beta.projectId, "each database has its own _project_id");

  const sorted = projects.map((project) => project.id).sort((a, b) => a.localeCompare(b));
  assert.deepEqual(projects.map((project) => project.id), sorted, "projects sort by database name");

  console.log(`PASS discovery: ${projects.map((project) => project.id).join(", ")} listed; non-beads and system databases skipped`);
}
