# How it works

`bds` is a thin, graph-aware UI over the `bd` CLI. It adds no schema to a
project's database and keeps no copy of the beads.

## Projects are databases

A project is a beads database on the configured Dolt server. Discovery runs
`SHOW DATABASES`, then reads `metadata._project_id` for each candidate. A
database without that row is not a beads project, and discovery skips it. The
app caches the results for 30 seconds. See
[`lib/projects.ts`](../lib/projects.ts).

## Every bead read and write goes through bd

Beads has no HTTP API. The app shells out to `bd … --json` with
`BD_JSON_ENVELOPE=1` and parses the output. Zod validates the result. The
bridge is [`lib/bd.ts`](../lib/bd.ts).

`bd` needs a directory that contains `.beads`. The app generates one descriptor
per project under `BDS_DATA_DIR/workspaces/` and runs `bd` there with the
server connection environment. It deletes and rebuilds the descriptors at every
boot. See [`lib/workspace.ts`](../lib/workspace.ts).

bd 1.4.0 only sends the Dolt password when a private source confirms the host
in the descriptor. The descriptor alone is not enough. Every `bd` call therefore
sets `BEADS_DOLT_SERVER_HOST` and `BEADS_DOLT_SERVER_PORT`. Without them, reads
fail with "no private source has confirmed" wherever bd has no local config file.

The app sets `BD_DOLT_AUTO_COMMIT=on` on every `bd` call. The change feed and
Dolt history depend on committed writes.

## Live updates poll a fingerprint

`fs.watch` cannot see writes from other `bd` processes. The database sees them.
While a browser subscribes to a project, the app polls one cheap fingerprint
per project: row counts and the newest `updated_at` across issues, comments,
dependencies and labels. A write through `bds` refreshes the cached fingerprint
and emits at once. See [`lib/change-feed.ts`](../lib/change-feed.ts).

The app clamps the interval from `BDS_POLL_SECONDS` to 1 to 30 seconds.

## Activity reads the events table

The activity feed and the insights panel read each database's `events` table.
Bead timestamps remain the fallback when an event is missing. See
[`lib/events.ts`](../lib/events.ts).

## Sessions and the request guard

The app issues HMAC-signed session cookies, so it needs no session store. The
password check, the cookie signing and the proxy-header trust live in
[`lib/auth.ts`](../lib/auth.ts). [`proxy.ts`](../proxy.ts) enforces them at one
choke point, along with the Host and Origin checks and the read-only guard.

Read-only is a viewing preference. It refuses writes from a browser that
selected it. It does not control access.
