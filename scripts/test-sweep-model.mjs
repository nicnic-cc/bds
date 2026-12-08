// Repro tests for the bug sweep's logic stack: auth redirects, board columns
// and human-gate readiness. Each test asserts the CORRECT behaviour, so it fails
// while the bug exists. Controls are cases that already work.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const cache = new Map();

function load(name) {
  if (cache.has(name)) return cache.get(name);
  const exports = {};
  cache.set(name, exports);
  const code = ts.transpileModule(
    readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  vm.runInNewContext(code, {
    exports,
    require: (id) => (id.startsWith("./") ? load(id.slice(2)) : require(id)),
    URL,
    console,
    process,
    Buffer,
  }, { filename: `${name}.ts` });
  return exports;
}

const { safeNext } = load("auth");
const { colOf } = load("board-columns");
const { readyHumanGate } = load("beads-view");

let testCount = 0;
let reproduced = 0;
let controlFailures = 0;

function test(name, fn) {
  testCount += 1;
  try {
    fn();
    console.log(`PASSES (bug not reproduced): ${name}`);
  } catch (error) {
    if (error?.code !== "ERR_ASSERTION") {
      console.error(`ERROR while running: ${name}`);
      throw error;
    }
    reproduced += 1;
    console.log(`FAILS as expected: ${name}`);
    console.log(error.message.split("\n").map((line) => `  ${line}`).join("\n"));
  }
}

function control(name, fn) {
  try {
    fn();
    console.log(`PASS control: ${name}`);
  } catch (error) {
    if (error?.code !== "ERR_ASSERTION") throw error;
    controlFailures += 1;
    console.log(`FAIL control (new finding): ${name}`);
    console.log(error.message.split("\n").map((line) => `  ${line}`).join("\n"));
  }
}

// A1: tab, CR and LF are stripped by the URL parser, so a same-site path can
// become protocol-relative (an open redirect) after safeNext approves it.
test("A1 safeNext rejects tab, CR and LF open redirects", () => {
  const problems = [];
  for (const [name, value] of [
    ["LF", "/\n/evil.com"],
    ["CR", "/\r/evil.com"],
    ["TAB", "/\t/evil.com"],
  ]) {
    const next = safeNext(value);
    if (next !== "/") {
      problems.push(`${name}: safeNext(${JSON.stringify(value)}) returned ${JSON.stringify(next)}, expected "/"`);
    }
    const origin = new URL(next, "https://bds.local/login").origin;
    if (origin !== "https://bds.local") {
      problems.push(`${name}: resolved origin ${origin}, expected https://bds.local`);
    }
  }
  assert.equal(problems.length, 0, problems.join(" | "));
});

control("A1 same-site and protocol-relative paths are handled", () => {
  assert.equal(safeNext("/p/alpha"), "/p/alpha");
  assert.equal(safeNext("//evil.com"), "/");
});

// B2: every bead the Board counts must land in a column. A `pinned` bead has no
// matching BOARD_COLUMNS test, so colOf drops it.
test("B2 a pinned bead is placed in a board column", () => {
  assert.notEqual(
    colOf({ id: "pinned-1", status: "pinned", dependencies: [] }, new Map()),
    null,
    "a pinned bead has no column, so the Board drops it",
  );
});

control("B2 an open unblocked bead is Ready", () => {
  assert.equal(
    colOf({ id: "open-1", status: "open", dependencies: [] }, new Map()),
    "ready",
  );
});

// G4: needsHuman excludes deferred beads, so a deferred human gate must not be
// reported as ready either.
test("G4 a deferred human gate is not ready", () => {
  assert.equal(
    readyHumanGate(
      { issue_type: "gate", await_type: "human", status: "deferred", dependencies: [] },
      new Map(),
    ),
    false,
    "a deferred gate still passes readiness",
  );
});

control("G4 an open unblocked human gate is ready", () => {
  assert.equal(
    readyHumanGate(
      { issue_type: "gate", await_type: "human", status: "open", dependencies: [] },
      new Map(),
    ),
    true,
  );
});

console.log(`\nSummary: ${reproduced}/${testCount} tests failed as expected, ${controlFailures} control failure(s).`);
// Red while any bug reproduces, green once every fix lands and controls pass.
process.exitCode = reproduced > 0 || controlFailures > 0 ? 1 : 0;
