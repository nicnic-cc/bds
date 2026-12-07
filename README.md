<div align="center">

<img src="public/icons/icon-192.png" alt="bds" width="88" height="88">

<h1>bds</h1>

<p>
  <b>A self-hosted, single-operator web UI for <a href="https://github.com/gastownhall/beads">Beads</a></b> — Steve Yegge's
  graph-based issue tracker for AI coding agents.<br/>
  <i>One container, one external Dolt server, one password.</i>
</p>

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-0e7490?style=flat-square" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js&logoColor=white" alt="Next.js 16">
  <img src="https://img.shields.io/badge/Deploy-Docker_Compose-2496ed?style=flat-square&logo=docker&logoColor=white" alt="Docker Compose">
</p>

<p>
  <img src=".github/screens/home.png" alt="bds home dashboard with due deferred beads and a cross-project activity feed" width="860">
</p>

<table>
  <tr>
    <td width="50%" align="center"><img src=".github/screens/board.png" alt="bds board with Backlog, Ready, In Progress, Blocked and Done columns"><br/><sub><b>Board — Backlog, Ready, In Progress, Blocked and Done</b></sub></td>
    <td width="50%" align="center"><img src=".github/screens/detail.png" alt="Bead detail drawer with inline editing, dependencies and comments"><br/><sub><b>Detail drawer — inline edit, dependencies and comments</b></sub></td>
  </tr>
</table>

<p align="center">
  <img src=".github/screens/graph.png" alt="Interactive dependency graph" width="860"/><br/>
  <sub><b>Dependency graph</b></sub>
</p>

</div>

---

`bds` is a web board for **[Beads](https://github.com/gastownhall/beads)**
(`bd`), the distributed graph issue tracker. Beads ships a CLI but no visual UI
that also creates work. `bds` gives one operator a fast, graph-aware board on top
of a tracker built for AI agents.

A project is a database on one Dolt SQL server. `bds` runs as one container. It
discovers the databases, reads and writes beads through the `bd` CLI, and keeps
its own config and attachments under `BDS_DATA_DIR`.

## Quick start

The compose file starts `bds` against one Dolt server. It is the supported
deployment. Run one `bds` instance only: the config cache and change feed live in
the process.

### Prerequisites

- Docker with the Compose plugin.
- A host with `git` and the [`bd`](https://github.com/gastownhall/beads) CLI to
  create projects. Project creation stays out of band.
- A DNS name and a TLS-terminating reverse proxy for anything beyond a local
  trial. See [Reverse proxy](#reverse-proxy).

### 1. Configure

```bash
cp .env.example .env
```

Fill in `DOLT_PASSWORD`, `BDS_PASSWORD`, `BDS_SESSION_SECRET` and `BDS_HOST`.
Generate the session secret with `openssl rand -base64 32`.

### 2. Start Dolt and create its app user

The Dolt image ships only a local `root` account. Create the `bds` user before
the app starts:

```bash
docker compose up -d dolt

docker compose exec dolt dolt sql \
  -q "CREATE USER 'bds'@'%' IDENTIFIED BY '<DOLT_PASSWORD>';"

docker compose exec dolt dolt sql \
  -q "GRANT ALL PRIVILEGES ON *.* TO 'bds'@'%';"
```

Replace `<DOLT_PASSWORD>` with the same value as `.env`. The global grant covers
databases you create later. The Dolt healthcheck logs in as `bds`, so bds starts
only after this step succeeds.

### 3. Start bds

```bash
docker compose up -d
```

The app answers on port 3000. Open `http://localhost:3000` and sign in with
`BDS_PASSWORD`. A request through a proxy must use `BDS_HOST` as its hostname.

### 4. Create a project

A project is a database that carries a beads `metadata` table. Create one on a
host with `git` and `bd`. The compose Dolt port is not published by default.
Uncomment the loopback mapping in `compose.yaml` for this step:

```yaml
    ports:
      - "127.0.0.1:13306:3307"
```

Then run:

```bash
BEADS_DOLT_PASSWORD='<DOLT_PASSWORD>' bd init --server --external \
  --server-host 127.0.0.1 --server-port 13306 \
  --server-user bds --prefix my-project
```

Use the `bds` user, not `root`: the Dolt image's root account accepts only
local connections, and the published port reaches the container from the host.

Refresh the project list in the UI. The new database appears after discovery
runs. Remove the port mapping when you finish, or keep it on loopback.

### 5. Use the board

The board reads and writes through `bd`. Open a project from the home list. See
[Features](#features) for the views.

## Configuration

Every setting is an environment variable read at request time. A missing
required variable stops the app at boot and names itself.

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `BDS_DOLT_HOST` | yes | none | Dolt SQL server host. |
| `BDS_DOLT_PORT` | no | `3307` | Dolt SQL server port. |
| `BDS_DOLT_USER` | yes | none | MySQL user for discovery, reads and `bd`. |
| `BEADS_DOLT_PASSWORD` | no | empty | Password for the app user and every `bd` call. |
| `BDS_DOLT_TLS` | no | off | Set to `1` for a TLS Dolt connection. |
| `BDS_DATA_DIR` | no | `/data` | Writable data directory. |
| `BDS_ACTOR` | no | `me` | First-run actor name. |
| `BDS_AUTH_MODE` | no | `password` | `password`, `proxy` or `none`. |
| `BDS_AUTH_PASSWORD` | password mode | none | Login password. |
| `BDS_SESSION_SECRET` | password mode | none | Cookie signing secret. |
| `BDS_PROXY_SECRET` | proxy mode | none | Shared secret for the trusted proxy. |
| `BDS_ALLOWED_HOSTS` | no | none | Extra hostnames the app answers to. |
| `BDS_DATABASES` | no | all | Comma-separated database allowlist. |
| `BDS_EXCLUDE_DATABASES` | no | none | Comma-separated database denylist. |
| `BDS_POLL_SECONDS` | no | `3` | Change-feed poll interval, clamped to 1–30. |
| `BDS_BD_BIN` | no | `bd` | Path to the `bd` binary. |
| `BDS_BD_TIMEOUT_SECONDS` | no | `30` | Hard timeout for every `bd` call and Dolt query. |
| `BDS_PUBLIC_URL` | no | none | Public origin for secure cookies and links. |
| `BDS_ALLOW_INSECURE` | no | off | Set to `1` to allow `BDS_AUTH_MODE=none`. |

`BDS_DOLT_TLS=1` also sets `BEADS_DOLT_SERVER_TLS=1` for every `bd` call.

The compose file sets the variables it needs from `.env`. To change one, edit
`.env` and run `docker compose up -d` again.

### Data directory

```
/data/
  config.json
  attachments/<projectId>/<beadId>/<file>
  workspaces/<projectId>/.beads/metadata.json
  workspaces/<projectId>/.beads/dolt-server.port
```

`config.json` holds settings and board orders. It does not hold a project list.
A project is always a live database on the configured server.

`attachments/` is user data. Back it up. `workspaces/` is a generated cache. The
app deletes and rebuilds it at every boot, so it is never backed up.

Compose uses a named volume for `/data`. If you bind-mount a host directory
there instead, make it writable by uid `1001`, the container's `nextjs` user.

### Backups

Back up two things: the Dolt data volume and `BDS_DATA_DIR`. Skip
`workspaces/`, which the app regenerates.

Stop the stack for a consistent volume copy. Volume names carry the compose
project prefix (the directory name by default):

```bash
docker compose stop

docker run --rm -v bds_bds-data:/data:ro -v "$PWD":/backup alpine \
  tar czf /backup/bds-data.tgz --exclude='./workspaces' -C /data .
docker run --rm -v bds_dolt-data:/var/lib/dolt:ro -v "$PWD":/backup alpine \
  tar czf /backup/dolt-data.tgz -C /var/lib/dolt .

docker compose start
```

For a logical copy without stopping Dolt, run `dolt dump` once per database
inside the Dolt container. The container mounts the data root at
`/var/lib/dolt`, with one directory per database:

```bash
docker compose exec dolt sh -c \
  'cd /var/lib/dolt/my-project && dolt dump --file-name /tmp/my-project.sql'
docker compose cp dolt:/tmp/my-project.sql ./my-project.sql
```

Add `--force` to overwrite an existing dump. A logical dump restores with
`dolt sql` or the MySQL client.

To restore, extract both volumes and start the stack:
`docker compose up -d`. Descriptors rebuild on boot, so a restored
`workspaces/` is not needed.

### Reverse proxy

The app speaks plain HTTP on port 3000. Put TLS at the proxy, keep the browser
`Host` header, and send `X-Forwarded-Proto: https`. The proxy must disable
response buffering for the change stream. An nginx example:

```nginx
server {
  listen 443 ssl;
  server_name bds.example.com;

  ssl_certificate     /etc/ssl/certs/bds.example.com.pem;
  ssl_certificate_key /etc/ssl/private/bds.example.com.key;

  location /api/p/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;

    # The change stream is server-sent events. Buffering stalls it.
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 3600s;
  }

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  }
}

server {
  listen 80;
  server_name bds.example.com;
  return 301 https://$host$request_uri;
}
```

Set `BDS_HOST=bds.example.com`. The app then answers that hostname. It keeps
answering `localhost` and IP addresses. Subpath hosting is not supported: serve
the app at the root of its hostname.

Do not expose the Dolt port to an untrusted network. If bds and Dolt are
separate hosts, enable `BDS_DOLT_TLS=1` and terminate Dolt TLS with a
certificate the app trusts. Test the pair before exposing it.

## Authentication

`bds` has one operator, one password, and no accounts or roles.

- `password` (default): a login page and a signed session cookie. Five failed
  attempts per 15 minutes are refused.
- `proxy`: a trusted reverse proxy sends `X-BDS-Proxy-Secret` and
  `X-Forwarded-User`. There is no login page.
- `none`: requires `BDS_ALLOW_INSECURE=1`. It is a development mode and logs a
  warning at boot.

Public paths are the login flow, `/api/healthz`, `/api/readyz`, and static
assets. Every other page redirects to `/login`. Every other API route returns
`401` without a session.

The app serves `/api/healthz` for liveness and `/api/readyz` for readiness.
`healthz` is always `200` while the process runs. `readyz` returns `503` when
Dolt or the `bd` binary is unavailable.

## Features

- **Home** — due deferred beads, a combined activity feed across every project,
  and a project switcher that lists discovered databases.
- **Board** — five columns (Backlog · Ready · In Progress · Blocked · Done).
  Cards show id, type, priority, assignee, dependency and comment counts, and
  origin. Filter by type, priority and origin, search full text, and hide or
  show archived beads. Drag cards between columns to change status.
- **List** — the same columns as rows, for scanning a longer queue.
- **Epics** — live `closed ÷ children` progress bars, expandable child lists,
  and a way to add a child straight into an epic.
- **Focus** — current work in three columns: In flight, Blocked and Next up.
  Group by assignee, and optionally show recent completions. See
  [Focus view](#focus-view).
- **Graph** — an interactive dependency graph. Drag from one node to another to
  add a dependency.
- **Insights** — throughput, created versus closed, cycle time, aging work and
  work-in-progress limits, split by human and agent where useful.
- **Activity** — the newest human and agent actions, read from the database
  `events` table.
- **Needs You** — beads an agent flagged for a decision, with a reply box and
  human approval gates.
- **Create and edit** — add tasks and epics with type, priority, description,
  assignee, labels, parent epic and start-in-backlog. Edit status and priority
  inline.
- **Detail drawer** — inline editing, typed dependencies, comments, and a strip
  that gathers links and attachments from the bead.
- **Archive and delete** — archive is a reversible `bd close` plus an `archived`
  label. Delete is `bd delete`, behind a confirm.
- **Human and agent attribution** — every bead and comment shows 👤 or 🤖,
  derived from a configurable human allowlist.
- **Settings** — connection target, bd and schema versions, actor, allowlist,
  poll interval, theme, time format and logout.
- **Keyboard and command palette** — `n` new, `/` search, `?` shortcuts,
  `Cmd/Ctrl+K` palette, `Esc` closes the drawer or dialog, and `G` sequences
  jump between views.
- **Install as an app** — the PWA manifest lets a browser install `bds` in a
  standalone window. See [Install as an app](#install-as-an-app-pwa).

### Backlog and attribution

- **Backlog** maps to beads' built-in `deferred` status. **Ready** means open and
  unblocked. Dragging between columns runs `bd update --status` or `bd close`.
- Beads has no human-versus-agent flag, so the UI stamps its own writes with the
  session actor. Anyone in the human allowlist renders as 👤, and everyone else
  renders as 🤖.
- **Archive** is `bd close` plus an `archived` label, which is reversible.
  **Delete** is `bd delete`.

## Focus view

Focus is an optional view for current work: In flight, Blocked and Next up
(open, unblocked P0/P1 work). Board is the default whenever you open or reload a
project. Turn on **Use Focus as the default view** in Settings to start in Focus
instead. The toggle is off by default and saves in the current browser.

Choose **Group by → Assignee** in the Focus header to compare each assignee's
work across those columns. Work without an assignee gets its own **No assignee**
row. Choose **None** to return to the original layout.

Turn on **Recently finished** to add the latest seven matching completions,
ordered by completion time. The count shows how many are displayed out of the
full matching set. **Show all … completed** expands it, and **Show latest 7**
restores the summary. Label-lane filters apply before this limit. Active and
blocked work is never capped, and archived beads stay excluded.

These are display controls for the current Focus visit. They do not change bead
data or the project landing-view preference. Keyboard navigation, detail links
and read-only protections also work in the grouped layout.

Set `SCOTTY_LANE_PREFIX=ctx:` to enable lane filters from labels such as
`ctx:frontend`. Without a prefix, lane filters are hidden. If a selected lane
vanishes during a live refresh, Focus shows all lanes again.

Lower-priority backlog and completed work remain available in Board and List.

## Read-only viewing

Enable **Read-only mode** in Settings to monitor progress without editing beads.
The slim **Read Only Mode** banner stays above the project workspace. Click it
to keep or disable the mode, choose a small or large banner, or pick its
background and text colors. Appearance changes are saved automatically in this
browser.

The mode applies to the current browser session, including its other tabs. A
session cookie preserves it through reloads, and browser session restoration may
also restore that cookie. Other browser sessions are unaffected. Settings lets
you enable it again after dismissing the banner.

Set `SCOTTY_READ_ONLY=1` (or `true`) on the container to make read-only the
default for new browser sessions. A browser can explicitly override that default
from the banner. This is a viewing preference, not a permissions system. Project
write requests are rejected by the server while the requesting browser is
read-only. Application settings remain available.

## Install as an app (PWA)

`bds` ships a web app manifest and 192 and 512 pixel icons, so a browser can
install it as a standalone window. There is no service worker and no offline
mode. An installed `bds` still needs the server.

Install needs a secure origin. Open `bds` through the HTTPS reverse proxy.
`http://localhost:3000` also counts on the machine that runs the container. A
plain HTTP address on the LAN does not, so browsers do not offer install there.

On iOS, use Share → Add to Home Screen.

## How it works

- A project is a database on one configured Dolt server. Discovery runs
  `SHOW DATABASES`, then reads `metadata._project_id` for each candidate. A
  database without that row is not a beads project and is skipped.
- Beads has no HTTP API, so every bead read and write goes through the `bd` CLI
  (`bd … --json`, `BD_JSON_ENVELOPE=1`). The bridge is
  [`lib/bd.ts`](lib/bd.ts). The app adds zero new persisted schema.
- `bd` needs a directory that contains `.beads`. The app generates one
  descriptor per project under `BDS_DATA_DIR/workspaces/` and runs `bd` there
  with the server connection environment. The descriptors are regenerated at
  boot.
- Every `bd` call sets `BD_DOLT_AUTO_COMMIT=on`. The change feed and Dolt
  history depend on committed writes.
- Activity reads the database `events` table. Live updates poll a cheap
  fingerprint per project while a browser subscribes, and emit immediately on a
  write made through bds.
- Sessions and the password check live in [`lib/auth.ts`](lib/auth.ts).
  [`proxy.ts`](proxy.ts) enforces them at one choke point, along with the Host
  and Origin checks.

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind v4 · shadcn/ui ·
TanStack Query (polling and optimistic drag-and-drop) · dnd-kit (board) ·
@xyflow/react (dependency graph) · mysql2 (Dolt discovery and reads) · Zod
(validates `bd` output *and* forms).

## Project layout

```
app/                    # pages and API route handlers
  api/healthz/          # liveness
  api/readyz/           # Dolt and bd readiness
  api/auth/             # login, logout, session
  api/projects/         # discovery and refresh
  api/p/[projectId]/    # beads, comments, dependencies, attachments, stream
lib/
  env.ts                # runtime settings from the environment
  dolt.ts               # mysql2 pool and discovery cache
  projects.ts           # discovery filters and _project_id probe
  workspace.ts          # generated .beads descriptors
  bd.ts                 # the bd CLI bridge
  change-feed.ts        # polled fingerprint and SSE subscribers
  events.ts             # database events to activity
  auth.ts               # sessions, password and proxy trust
  config.ts             # app settings under BDS_DATA_DIR
components/             # board, list, drawer, views, settings, home dashboard
proxy.ts                # host, auth and origin guard
```

## Verify

```bash
npm ci
npm run lint
npm run build
```

The self-host scripts in `scripts/` expect a Dolt server with two beads
databases. Point them at one with `BDS_TEST_DOLT_HOST`, `BDS_TEST_DOLT_PORT`,
`BDS_TEST_DOLT_USER` and `BDS_TEST_DOLT_PASSWORD`:

```bash
node scripts/test-readiness.mjs dolt-up
node scripts/test-auth.mjs redirect
node scripts/test-logging.mjs
```

The Playwright scripts share one app server started against the same fixture:

```bash
node scripts/lib/server-fixture.mjs
```

It prints `export` lines and keeps running. Paste them into another shell, then
run each `node scripts/<name>.mjs` one at a time.

## Security

Report vulnerabilities privately, not in a public issue. See
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)

`bds` is a fork of
[Bead Me Up Scotty](https://github.com/brendan-appstart/bead-me-up-scotty)
by Brendan.

> [!NOTE]
> **Built with AI help.** Coding agents wrote most of what bds adds to Bead Me
> Up Scotty. I reviewed each change, tried it in the app, and kept or threw it
> out. It's a personal tool shaped around my workflow, not a polished product.
> The board itself has no AI in it, so no summaries or recommendations.
