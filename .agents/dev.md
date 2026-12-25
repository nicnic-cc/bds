# Development

Code style and repo rules are in [`AGENTS.md`](../AGENTS.md).

## Requirements

- Node.js: `package.json` `engines` (>=20). The container builds on Node 26.
- `bd` on `PATH` for the integration scripts, at the `Dockerfile`'s `BD_VERSION`.
- Docker with the Compose plugin for the image and deployment checks.
- A Dolt server with beads databases for the integration scripts.

If you bump `BD_VERSION` in the `Dockerfile`, check the new bd's minimum Dolt version against the `dolt` tag in `compose.yaml`. bd refuses an older server, and it has no override. If the tag stays too old, every Compose install breaks.

## Checks before committing

```bash
npm ci
npm run lint
npm run build
```

The deployment checks:

```bash
docker compose config -q
docker compose build
```

## Integration scripts

The `scripts/test-*.mjs` scripts spawn their own app against a Dolt fixture. Point them at it with `BDS_TEST_DOLT_HOST`, `BDS_TEST_DOLT_PORT`, `BDS_TEST_DOLT_USER` and `BDS_TEST_DOLT_PASSWORD`.

Unset `BEADS_DOLT_SERVER_USER` first. It overrides the fixture's user, and `bd` then fails with `Access denied`.

For screenshots, `scripts/seed-demo.mjs` fills a throwaway Dolt server with
eight weeks of invented history. It reads `BDS_TEST_DOLT_*`, and `--force`
replaces the demo database.

The Playwright scripts share one app server:

```bash
node scripts/lib/server-fixture.mjs
```

It prints `export` lines and keeps running. Paste them into another shell, then run each browser script one at a time. Install the browser once with `npx playwright install chromium`.

## Live try

Serve on port 3000, bound to all interfaces, so the phone can reach it:

```bash
npm run build && npm start -- -H 0.0.0.0 -p 3000
```

The phone loads the host's LAN address. If the phone reaches the app through an HTTPS proxy hostname instead, add `BDS_ALLOWED_HOSTS=<that hostname>` to the start command. Without it bds refuses the request, because it answers only localhost and IP addresses by default.

Port 3000 is fixed because an installed PWA keeps the origin it was installed from. Phone-specific CSS rules are in `notes/ios-safe-areas.md`.
