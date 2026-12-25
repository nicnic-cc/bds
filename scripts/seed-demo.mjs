// Seeds a demo project with eight weeks of invented history, for screenshots.
// Point it at a throwaway Dolt server with BDS_TEST_DOLT_* or --host and
// friends, then run:
//   node scripts/seed-demo.mjs --force
// It creates, or with --force replaces, only the demo database (default
// "prairie"). The dates go straight into the issues and events tables, because
// bd always stamps the current time.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import mysql from "mysql2/promise";

const exec = promisify(execFile);
const DAY = 86_400_000;
const WEEKS = 8;

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) fail(`--${name} needs a value.`);
  return value;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const force = process.argv.includes("--force");
const prefix = option("prefix", "prairie");
if (!/^[a-z][a-z0-9_]*$/.test(prefix)) fail("--prefix must be a lowercase database name.");

const host = option("host", process.env.BDS_TEST_DOLT_HOST ?? "127.0.0.1");
const port = Number(option("port", process.env.BDS_TEST_DOLT_PORT ?? "13307"));
const user = option("user", process.env.BDS_TEST_DOLT_USER ?? "root");
const password = option("password", process.env.BDS_TEST_DOLT_PASSWORD ?? "");

if (!["127.0.0.1", "localhost", "::1"].includes(host) && !force) {
  fail("Refusing a remote Dolt server without --force. This script drops a database.");
}

const now = new Date();
const day0 =
  Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
  (WEEKS * 7 - 1) * DAY;
const at = (day, hour) => new Date(day0 + day * DAY + hour * 3_600_000);

/**
 * day is the creation day, counted from the oldest day. A bead without a
 * status was created and closed, and gets its claimed and closed days from the
 * schedule below. A bead with a status stays open, and `claimed` is the day
 * work started. Days run 0 to 55, so day 55 is today.
 */
const beads = [
  // Epics.
  { title: "Search that keeps up", type: "epic", pri: 1, actor: "riley", day: 0 },
  { title: "Backups you can trust", type: "epic", pri: 2, actor: "riley", day: 7 },
  { title: "Onboarding", type: "epic", pri: 2, actor: "jordan", day: 16 },
  { title: "Sync engine", type: "epic", pri: 1, actor: "codex", day: 29 },

  // Search.
  { title: "Search-as-you-type", type: "task", pri: 0, actor: "riley", day: 0, group: "Search that keeps up" },
  { title: "Rank results by recency", type: "task", pri: 1, actor: "jordan", day: 1, group: "Search that keeps up" },
  { title: "Result count is wrong", type: "bug", pri: 1, actor: "jordan", day: 1, group: "Search that keeps up" },
  { title: "Empty state copy", type: "task", pri: 2, actor: "codex", day: 4, group: "Search that keeps up" },
  { title: "Search analytics", type: "task", pri: 2, actor: "codex", day: 44, status: "open", group: "Search that keeps up" },

  // Backups.
  { title: "Scheduled backups", type: "chore", pri: 1, actor: "riley", day: 7, group: "Backups you can trust" },
  { title: "Encrypt backups", type: "feature", pri: 0, actor: "codex", day: 7, group: "Backups you can trust" },
  { title: "Restore walkthrough", type: "task", pri: 1, actor: "jordan", day: 10, group: "Backups you can trust" },
  { title: "Audit log for restores", type: "task", pri: 3, actor: "codex", day: 45, status: "deferred", due: 55, group: "Backups you can trust" },
  { title: "Offsite copy", type: "feature", pri: 0, actor: "riley", day: 34, claimed: 36, status: "in_progress", group: "Backups you can trust" },

  // Onboarding.
  { title: "Skip button on every step", type: "feature", pri: 1, actor: "jordan", day: 16, group: "Onboarding" },
  { title: "Progress dots", type: "task", pri: 2, actor: "jordan", day: 16, group: "Onboarding" },
  { title: "Welcome video", type: "task", pri: 2, actor: "codex", day: 19, group: "Onboarding" },
  { title: "Reset tour", type: "task", pri: 2, actor: "riley", day: 47, status: "open", group: "Onboarding" },

  // Sync.
  { title: "Sync conflict banner", type: "bug", pri: 1, actor: "codex", day: 29, group: "Sync engine" },
  { title: "Offline queue", type: "feature", pri: 2, actor: "riley", day: 29, status: "deferred", due: 53, group: "Sync engine" },
  { title: "Replay order", type: "task", pri: 1, actor: "jordan", day: 32, claimed: 34, status: "blocked", group: "Sync engine" },
  { title: "Conflict log", type: "feature", pri: 1, actor: "codex", day: 36, claimed: 38, status: "in_progress", group: "Sync engine" },

  // Standalone work.
  { title: "Rate-limit the upload endpoint", type: "task", pri: 0, actor: "codex", day: 2 },
  { title: "Ship the new onboarding", type: "feature", pri: 2, actor: "riley", day: 18 },
  { title: "Fix the date picker", type: "bug", pri: 2, actor: "codex", day: 20 },
  { title: "Retry failed exports", type: "task", pri: 1, actor: "riley", day: 21 },
  { title: "Crash on empty import", type: "bug", pri: 0, actor: "jordan", day: 21 },
  { title: "Session timeout warning", type: "task", pri: 2, actor: "jordan", day: 23 },
  { title: "Keyboard shortcut sheet", type: "task", pri: 2, actor: "riley", day: 26 },
  { title: "Dark theme contrast", type: "bug", pri: 2, actor: "jordan", day: 27 },
  { title: "Delete confirmation copy", type: "task", pri: 2, actor: "riley", day: 30 },
  { title: "Error page illustrations", type: "task", pri: 2, actor: "codex", day: 31 },
  { title: "Import progress bar", type: "task", pri: 2, actor: "jordan", day: 33 },
  { title: "Rate-limit docs", type: "task", pri: 3, actor: "codex", day: 36 },
  { title: "Polish the empty states", type: "task", pri: 2, actor: "jordan", day: 38 },
  { title: "Fix the sync retry", type: "bug", pri: 0, actor: "codex", day: 38 },
  { title: "Update the import help", type: "task", pri: 2, actor: "riley", day: 40 },
  { title: "Release the search beta", type: "feature", pri: 1, actor: "riley", day: 41 },

  // Open work.
  { title: "Gate the search rollout", type: "decision", pri: 1, actor: "riley", day: 42, status: "open" },
  { title: "CSV export", type: "feature", pri: 2, actor: "codex", day: 42, status: "open" },
  { title: "Undo after bulk edit", type: "task", pri: 1, actor: "riley", day: 40, claimed: 43, status: "in_progress" },
  { title: "Mobile bottom nav", type: "task", pri: 2, actor: "jordan", day: 45, claimed: 48, status: "in_progress" },
  { title: "Bundle size budget", type: "task", pri: 3, actor: "codex", day: 48, status: "deferred", due: 58 },
];

// Deterministic, so every run shows the same history.
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}
const random = makeRandom(0xbead5);

/** Workdays, because nobody here closes a ticket on a Saturday. */
function workday(day) {
  const weekday = new Date(day0 + day * DAY).getUTCDay();
  return weekday === 0 || weekday === 6 ? workday(day + 1) : day;
}

/** The last workday that is not in the future, for a close that ran long. */
function lastWorkday(day) {
  const weekday = new Date(day0 + day * DAY).getUTCDay();
  return weekday === 0 || weekday === 6 ? lastWorkday(day - 1) : day;
}

/** Working days from creation to close, by type. A bug waits for a report. */
const CYCLES = {
  chore: [1, 3],
  task: [1, 5],
  bug: [2, 6],
  feature: [4, 12],
  decision: [1, 2],
  epic: [10, 30],
};

const int = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));

const epicIds = new Map();

async function main() {
  await checkBd();
  const db = await mysql.createConnection({ host, port, user, password });
  const [existing] = await db.query(
    "SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?",
    [prefix],
  );
  if (existing.length && !force) {
    await db.end();
    fail(`Database "${prefix}" exists. Rerun with --force to replace it.`);
  }
  if (existing.length) await db.query("DROP DATABASE `" + prefix + "`");
  await db.end();

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bds-seed-"));
  const gitConfig = path.join(dir, ".gitconfig");
  fs.writeFileSync(gitConfig, "[user]\n\tname = Demo Seed\n\temail = demo@example.invalid\n");
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: gitConfig,
    BEADS_ACTOR: "seed",
    BEADS_DOLT_PASSWORD: password,
    // bd 1.4.0 writes --server-port at init, then dials 3307 on the next call
    // anyway. The env var outranks every other port source.
    BEADS_DOLT_SERVER_HOST: host,
    BEADS_DOLT_SERVER_PORT: String(port),
  };

  try {
    await exec(
      "bd",
      [
        "init", "--server", "--external",
        "--server-host", host,
        "--server-port", String(port),
        "--server-user", user,
        "--prefix", prefix,
        "--non-interactive",
      ],
      { cwd: dir, env },
    );
    const created = await createBeads(dir, env);
    await backdate(created);
    const closedCount = created.filter((b) => b.closed).length;
    console.log(
      `Seeded ${prefix}: ${created.length} beads, ${closedCount} closed, ` +
        `from ${at(0, 9).toISOString().slice(0, 10)} to ${at(55, 9).toISOString().slice(0, 10)}.`,
    );
    console.log(`Project id: ${prefix}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function checkBd() {
  try {
    await exec("bd", ["version"]);
  } catch {
    fail("bd is not on PATH. Install it first, at the Dockerfile's BD_VERSION.");
  }
}

async function createBeads(dir, env) {
  const created = [];
  const idsByTitle = new Map();
  const humanCloses = new Set();
  for (const [index, spec] of beads.entries()) {
    const createdDay = workday(spec.day);
    const open = spec.status !== undefined;
    let claimed = null;
    let closed = null;
    let closer = spec.actor;
    if (open) {
      if (spec.claimed !== undefined) claimed = at(workday(spec.claimed), 10 + (index % 5));
    } else {
      const [lo, hi] = CYCLES[spec.type] ?? CYCLES.task;
      const closeDay = Math.min(workday(createdDay + int(lo, hi)), lastWorkday(55));
      const claimDay = Math.min(workday(createdDay + int(0, 3)), closeDay);
      claimed = at(claimDay, 10 + (index % 5));
      closed = at(closeDay, 14 + (index % 4));
      // One human close a day at most. The rest of the batch is the agent's.
      const human = !humanCloses.has(closeDay) && random() < 0.3;
      closer = human ? (spec.actor === "codex" ? "riley" : spec.actor) : "codex";
      if (human) humanCloses.add(closeDay);
    }
    const status = open ? spec.status : "in_progress";

    const args = [
      "create", spec.title,
      "-t", spec.type,
      "-p", String(spec.pri),
      "-s", status,
      "--actor", spec.actor,
      "--silent",
    ];
    if (spec.group) args.push("--parent", epicIds.get(spec.group));
    const { stdout } = await exec("bd", args, { cwd: dir, env: { ...env, BEADS_ACTOR: spec.actor } });
    const id = stdout.trim().split("\n").pop();
    if (spec.type === "epic") epicIds.set(spec.title, id);
    if (closed) {
      await exec(
        "bd",
        ["close", id, "--reason", "Finished in the demo history.", "--actor", closer],
        { cwd: dir, env: { ...env, BEADS_ACTOR: closer } },
      );
    }
    idsByTitle.set(spec.title, id);
    created.push({
      id,
      spec,
      actor: spec.actor,
      closer,
      created: at(createdDay, 9 + (index % 5)),
      claimed,
      closed,
      status: closed ? "closed" : status,
    });
  }
  for (const [child, parent] of [
    ["Result count is wrong", "Search-as-you-type"],
    ["Restore walkthrough", "Encrypt backups"],
    ["Replay order", "Sync conflict banner"],
  ]) {
    await exec(
      "bd",
      ["dep", "add", idsByTitle.get(child), idsByTitle.get(parent)],
      { cwd: dir, env },
    );
  }
  return created;
}

async function backdate(created) {
  const db = await mysql.createConnection({ host, port, user, password, database: prefix });
  try {
    for (const bead of created) {
      const updated = bead.closed ?? bead.claimed ?? bead.created;
      const deferUntil = bead.spec.due === undefined ? null : at(bead.spec.due, 9);
      await db.query(
        "UPDATE issues SET created_at = ?, updated_at = ?, closed_at = ?, created_by = ?, assignee = ?, status = ?, defer_until = ? WHERE id = ?",
        [bead.created, updated, bead.closed, bead.actor, bead.closer, bead.status, deferUntil, bead.id],
      );
      await db.query("DELETE FROM events WHERE issue_id = ?", [bead.id]);
      const events = [["created", bead.actor, bead.created, null]];
      if (bead.claimed) events.push(["claimed", bead.closer, bead.claimed, null]);
      if (bead.closed) {
        events.push(["closed", bead.closer, bead.closed, "Finished in the demo history."]);
      }
      for (const [type, actor, when, comment] of events) {
        await db.query(
          "INSERT INTO events (id, issue_id, event_type, actor, old_value, new_value, comment, created_at) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?)",
          [randomUUID(), bead.id, type, actor, comment, when],
        );
      }
    }
  } finally {
    await db.end();
  }
}

await main();
