// Isolated server only. The authenticated checks carry an invalid body, or hit
// the discovery refresh, so nothing is ever written.
import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright';
import { checkHost, checkOrigin, isAllowedHost, hostnameOf } from '../lib/request-guard.ts';
import { startServer } from './lib/server-fixture.mjs';

// ── Pure decision table ─────────────────────────────────────────────────────
for (const h of ['localhost:3000', 'LOCALHOST', 'app.localhost:1', '127.0.0.1:19847', '[::1]:3000', '192.168.1.20:3000', 'localhost.:3000']) {
  assert.equal(isAllowedHost(h), true, `${h} should be allowed`);
}
for (const h of ['evil.example:3000', 'localhost.evil.example', '127.0.0.1.nip.io', 'mybox.local:3000', '999.1.1.1']) {
  assert.equal(isAllowedHost(h), false, `${h} should be refused`);
}
assert.equal(isAllowedHost('mybox.local:3000', 'mybox.local, other'), true);
assert.equal(isAllowedHost('anything.example', '*'), true);
assert.equal(hostnameOf('[::1]:3000'), '::1');

const base = { host: 'localhost:3000', secFetchSite: null };
assert.equal(checkHost({ host: 'localhost:3000' }).ok, true);
assert.equal(checkHost({ host: 'mybox.local:3000' }).ok, false);
assert.equal(checkHost({ host: 'mybox.local:3000', allowedHosts: 'mybox.local' }).ok, true);
assert.equal(checkOrigin({ ...base, method: 'POST', origin: 'http://localhost:3000' }).ok, true);
assert.equal(checkOrigin({ ...base, method: 'POST', origin: null }).ok, true, 'non-browser clients send no Origin');
assert.equal(checkOrigin({ ...base, method: 'POST', origin: 'http://evil.example' }).ok, false);
assert.equal(checkOrigin({ ...base, method: 'POST', origin: 'http://localhost:5173' }).ok, false, 'another local port is another site');
assert.equal(checkOrigin({ ...base, method: 'POST', origin: 'null' }).ok, false);
assert.equal(checkOrigin({ ...base, method: 'DELETE', origin: null, secFetchSite: 'cross-site' }).ok, false);
assert.equal(checkOrigin({ ...base, method: 'GET', origin: 'http://evil.example' }).ok, true, 'reads are protected by CORS, not refused');
assert.equal(checkOrigin({ host: '127.0.0.1:3000', method: 'POST', origin: 'https://tracker.example', secFetchSite: null, allowedHosts: 'tracker.example' }).ok, true, 'allowed proxy origin');
// "*" accepts any hostname but never re-enables cross-site writes.
assert.equal(checkHost({ host: 'anything.example', allowedHosts: '*' }).ok, true);
assert.equal(checkOrigin({ host: 'anything.example', method: 'POST', origin: 'http://anything.example', secFetchSite: null, allowedHosts: '*' }).ok, true);
assert.equal(checkOrigin({ host: 'localhost:3000', method: 'POST', origin: 'http://evil.example', secFetchSite: null, allowedHosts: '*' }).ok, false);
// Every refusal names the setting that would allow it.
const hostRefusal = checkHost({ host: 'mybox.local:3000' });
assert.match(hostRefusal.error, /BDS_ALLOWED_HOSTS=mybox\.local\b/);
assert.match(hostRefusal.error, /BDS_ALLOWED_HOSTS=\*/);
const originRefusal = checkOrigin({ ...base, method: 'POST', origin: 'https://tracker.example' });
assert.match(originRefusal.error, /tracker\.example/);
assert.match(originRefusal.error, /BDS_ALLOWED_HOSTS=tracker\.example/);

// ── Against the running app ─────────────────────────────────────────────────
const target = process.env.SCOTTY_TEST_URL;
assert.ok(target, 'Set SCOTTY_TEST_URL to the fixture app (node scripts/lib/server-fixture.mjs)');

function request(origin, method, path, headers = {}, body) {
  const { hostname, port } = new URL(origin);
  const finalHeaders = { Host: `${hostname}:${port}`, ...headers };
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname, port, method, path, headers: finalHeaders, setHost: false }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const { port } = new URL(target);
const own = `127.0.0.1:${port}`;
const json = { 'Content-Type': 'application/json' };
const code = (r) => { try { return JSON.parse(r.body).code; } catch { return undefined; } };

// CSRF: a page on another site posting a "simple" text/plain body.
let r = await request(target, 'POST', '/api/p/alpha/beads', { Host: own, Origin: 'http://evil.example', 'Content-Type': 'text/plain' }, '{}');
assert.equal(r.status, 403); assert.equal(code(r), 'cross_origin');
r = await request(target, 'POST', '/api/projects/refresh', { Host: own, 'Sec-Fetch-Site': 'cross-site', ...json }, '{}');
assert.equal(r.status, 403, 'Sec-Fetch-Site cross-site without Origin');
r = await request(target, 'PUT', '/api/config', { Host: own, Origin: 'null', ...json }, '{}');
assert.equal(r.status, 403, 'opaque origin');

// Same-origin browser writes and Origin-less tools reach the route. Discovery
// refreshed, so this is the live replacement for the removed add-by-path POST.
r = await request(target, 'POST', '/api/projects/refresh', { Host: own, Origin: `http://${own}`, ...json }, '{}');
assert.equal(r.status, 200, `same-origin write reaches discovery: ${r.body}`);
r = await request(target, 'POST', '/api/projects/refresh', { Host: own, ...json }, '{}');
assert.equal(r.status, 200, 'a tool without Origin reaches discovery');

// DNS rebinding: a forged hostname is refused for reads, pages and the event stream.
for (const path of ['/api/projects', '/api/config', '/', '/p/alpha', '/api/p/alpha/beads/stream']) {
  r = await request(target, 'GET', path, { Host: `rebind.evil.example:${port}` });
  assert.equal(r.status, 403, `${path} with a rebound Host`);
}
assert.equal(code(await request(target, 'GET', '/api/projects', { Host: `rebind.evil.example:${port}` })), 'host_not_allowed');
for (const host of [own, `localhost:${port}`, `10.0.0.5:${port}`]) {
  r = await request(target, 'GET', '/api/projects', { Host: host });
  assert.equal(r.status, 200, `${host} is a loopback name or IP literal`);
}
r = await request(target, 'GET', '/favicon.ico', { Host: `rebind.evil.example:${port}` });
assert.notEqual(r.status, 403, 'static assets stay outside the guard');

// The real UI still loads and its own writes still carry a matching Origin.
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${target}/p/alpha`);
  // Any rendered bead proves the page and its API reads got through.
  await page.locator('[data-keyboard-bead-id]').first().waitFor();
  const status = await page.evaluate(async () => (await fetch('/api/projects/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status);
  assert.equal(status, 200, 'browser same-origin write is not refused');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}

// ── Auth runs after the Host check and before the Origin check ──────────────
// The shared fixture runs auth off, so a password-mode server proves the order.
const password = 'guard-test-password';
const secret = 'guard-test-session-secret';
const guarded = await startServer({ auth: 'password', password, sessionSecret: secret, actor: 'guard-test' });
try {
  r = await request(guarded.base, 'GET', '/api/projects');
  assert.equal(r.status, 401, 'an unauthenticated API request is refused');
  assert.equal(code(r), 'unauthenticated');

  r = await request(guarded.base, 'GET', '/p/alpha');
  assert.equal(r.status, 302, 'an unauthenticated page redirects to login');
  const login = new URL(String(r.headers.location), guarded.base);
  assert.equal(login.pathname, '/login');
  assert.equal(login.searchParams.get('next'), '/p/alpha');

  // Host first: a rebound name is refused even when nobody is signed in.
  r = await request(guarded.base, 'POST', '/api/projects/refresh', { Host: `rebind.evil.example:${new URL(guarded.base).port}`, Origin: 'http://evil.example' });
  assert.equal(r.status, 403, 'Host is checked before authentication');
  assert.equal(code(r), 'host_not_allowed');

  // Auth before Origin: an anonymous cross-site write is a plain 401.
  r = await request(guarded.base, 'POST', '/api/projects/refresh', { Host: `127.0.0.1:${new URL(guarded.base).port}`, Origin: 'http://evil.example' });
  assert.equal(r.status, 401, 'authentication is checked before Origin');
  assert.equal(code(r), 'unauthenticated');

  r = await request(guarded.base, 'POST', '/api/auth/login', { ...json }, JSON.stringify({ password }));
  assert.equal(r.status, 200, `login succeeded: ${r.body}`);
  const setCookie = r.headers['set-cookie'];
  const cookie = (Array.isArray(setCookie) ? setCookie[0] : String(setCookie)).split(';')[0];
  assert.match(cookie, /^bds_session=/);

  const rebindPort = new URL(guarded.base).port;
  r = await request(guarded.base, 'POST', '/api/projects/refresh', { Host: `127.0.0.1:${rebindPort}`, Origin: 'http://evil.example', Cookie: cookie });
  assert.equal(r.status, 403, 'a signed-in cross-site write is refused by Origin');
  assert.equal(code(r), 'cross_origin');

  r = await request(guarded.base, 'POST', '/api/projects/refresh', { Host: `127.0.0.1:${rebindPort}`, Origin: `${guarded.base}`, Cookie: cookie, ...json }, '{}');
  assert.equal(r.status, 200, 'a signed-in same-origin write reaches the route');
  r = await request(guarded.base, 'POST', '/api/projects/refresh', { Host: `127.0.0.1:${rebindPort}`, Cookie: cookie, ...json }, '{}');
  assert.equal(r.status, 200, 'a signed-in tool without Origin reaches the route');
} finally {
  await guarded.stop();
}
console.log('PASS request guard: host, auth, Origin order; CSRF and DNS-rebinding requests refused; same-origin UI, tools and IP hosts allowed');
