// Isolated server only. Uses the fixture's alpha database and skips when bd is
// not installed. The beads it creates are deleted at the end.
// Under the single-operator spec, closeActor() returns the configured actor and
// never the OS user. A bead the configured operator claimed closes and
// archives; another actor's claim keeps bd's protection.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const base = process.env.SCOTTY_TEST_URL;
const dataDir = process.env.BDS_TEST_DATA_DIR;
assert.ok(base, 'Set SCOTTY_TEST_URL to the fixture app (node scripts/lib/server-fixture.mjs)');
assert.ok(dataDir, 'Set BDS_TEST_DATA_DIR from scripts/lib/server-fixture.mjs');
try { execFileSync('bd', ['--version'], { stdio: 'ignore' }); } catch {
  console.log('SKIP close actor: bd is not installed');
  process.exit(0);
}

const projectId = 'alpha';
// bd runs from the generated descriptor, which names the fixture database and
// server; the script supplies the connection password the descriptor omits.
const workspace = path.join(dataDir, 'workspaces', projectId);
assert.ok(
  fs.existsSync(path.join(workspace, '.beads', 'metadata.json')),
  `the fixture app generated ${projectId}'s workspace descriptor`,
);
const connection = {
  BEADS_DOLT_PASSWORD: process.env.BDS_TEST_DOLT_PASSWORD ?? '',
  BD_DOLT_AUTO_COMMIT: 'on',
};

const osUser = os.userInfo().username;
const newActor = 'Scotty Close Test Actor';
const json = { 'Content-Type': 'application/json' };
const created = [];
const before = await (await fetch(`${base}/api/config`)).json();
// The browser-mode cookie is per session, so carry it on every project write.
let cookie = '';
const writeHeaders = () => ({ ...json, ...(cookie ? { Cookie: cookie } : {}) });

const bd = (args, actor) => execFileSync('bd', args, {
  cwd: workspace,
  encoding: 'utf8',
  env: { ...process.env, ...connection, BEADS_ACTOR: actor },
});
const status = (id) => {
  const shown = JSON.parse(bd(['show', id, '--json'], osUser));
  return (Array.isArray(shown) ? shown[0] : shown).status;
};

try {
  const claimed = (assignee, actor = assignee) => {
    const id = JSON.parse(bd(['create', `claimed by ${assignee}`, '--json'], actor)).id;
    created.push(id);
    bd(['update', id, '--assignee', assignee, '-s', 'in_progress'], actor);
    return id;
  };
  const mine = claimed(newActor), mineToArchive = claimed(newActor), teammate = claimed('a-teammate');
  const oldOs = osUser === newActor ? null : claimed(osUser);

  // The fixture app starts read-only; this test drives the write path.
  const unlocked = await fetch(`${base}/api/viewer-mode`, { method: 'PUT', headers: json, body: JSON.stringify({ readOnly: false }) });
  assert.equal(unlocked.status, 200);
  const modeCookie = unlocked.headers.getSetCookie().find((header) => header.startsWith('scotty-viewer-mode='));
  assert.ok(modeCookie, 'unlocking editing set the browser-mode cookie');
  cookie = modeCookie.split(';')[0];
  // The configured operator is the same actor in Settings that bd claims with.
  assert.equal((await fetch(`${base}/api/config`, { method: 'PUT', headers: json, body: JSON.stringify({ humanActor: newActor }) })).status, 200);

  let r = await fetch(`${base}/api/p/${projectId}/beads/${mine}/status`, { method: 'POST', headers: writeHeaders(), body: JSON.stringify({ status: 'closed', reason: 'done' }) });
  assert.equal(r.status, 200, `closing the configured operator's claim: ${await r.text()}`);
  assert.equal(status(mine), 'closed');
  r = await fetch(`${base}/api/p/${projectId}/beads/${mineToArchive}/archive`, { method: 'POST', headers: writeHeaders() });
  assert.equal(r.status, 200, `archiving the configured operator's claim: ${await r.text()}`);
  assert.equal(status(mineToArchive), 'closed');
  r = await fetch(`${base}/api/p/${projectId}/beads/${teammate}/status`, { method: 'POST', headers: writeHeaders(), body: JSON.stringify({ status: 'closed' }) });
  assert.notEqual(r.status, 200, "a teammate's claim stays protected");
  assert.equal(status(teammate), 'in_progress');
  if (oldOs) {
    r = await fetch(`${base}/api/p/${projectId}/beads/${oldOs}/status`, { method: 'POST', headers: writeHeaders(), body: JSON.stringify({ status: 'closed' }) });
    assert.notEqual(r.status, 200, "the OS user is not a second operator");
    assert.equal(status(oldOs), 'in_progress');
  }
} finally {
  await fetch(`${base}/api/config`, { method: 'PUT', headers: json, body: JSON.stringify({ humanActor: before.humanActor }) });
  for (const id of created) {
    await fetch(`${base}/api/p/${projectId}/beads/${id}`, { method: 'DELETE', headers: writeHeaders() });
  }
}
console.log("PASS close actor: the configured actor closes and archives its claims; teammate and OS-user claims stay protected");
