<div align="center">

<img src="public/icons/icon-192.png" alt="bds" width="88" height="88">

<h1>bds</h1>

<p>
  <b>A local, single-user visual UI for <a href="https://github.com/gastownhall/beads">Beads</a></b> — Steve Yegge's
  graph-based issue tracker for AI coding agents.<br/>
  <i>Brainstorm, create, and organize work in the same place your AI agent does.</i>
</p>

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-0e7490?style=flat-square" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js&logoColor=white" alt="Next.js 16">
  <img src="https://img.shields.io/badge/Run_anywhere-scotty-22c55e?style=flat-square" alt="Global CLI: scotty">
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
  <img src=".github/screens/graph.png" alt="Interactive dependency graph" width="860"><br/>
  <sub><b>Dependency graph</b></sub>
</p>

</div>

---

`bds` is a local web UI for **[Beads](https://github.com/gastownhall/beads)**
(`bd`), the distributed graph issue tracker. Beads ships a powerful CLI but no
interactive visualizer that also lets you *create* work. `bds` fills that gap: a
fast, graph-aware task board for humans, on top of a tracker built for AI agents.

## Quick start

```bash
git clone https://github.com/nicnic-cc/bds.git bds
cd bds
npm ci
npm run build
npm link
scotty
```

Run `scotty` from a folder that contains a `.beads` repo to open that project,
or from anywhere to open the home dashboard. It starts the production server on a
free port and opens your browser. Requires Node 20+ and the
[`bd`](https://github.com/gastownhall/beads) binary on your `PATH`.

Other install options (development server, global copy, Docker) are below.

## Features

- **Home** — due deferred beads, a combined activity feed across every project,
  and a one-click project switcher.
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
- **Activity** — the newest human and agent actions, with the bead they touched.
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
- **Settings** — human actor and allowlist, poll interval, theme, time format
  and the default view.
- **Keyboard and command palette** — `n` new, `/` search, `?` shortcuts,
  `Cmd/Ctrl+K` palette, `Esc` closes the drawer or dialog, and `G` sequences
  jump between views.
- **Install as an app** — the PWA manifest lets a browser install `bds` in a
  standalone window. See [Install as an app](#install-as-an-app-pwa).

## How it works

- **Beads has no HTTP API**, so every bead read and write goes through the `bd`
  CLI (`bd … --json`, `BD_JSON_ENVELOPE=1`). The bridge is
  [`lib/bd.ts`](lib/bd.ts). `bd` stays the single source of truth, and the app
  adds **zero** new persisted schema.
- The home dashboard's due list comes from the same `bd export` as the bead
  list, which includes `defer_until` on bd 1.3.4. It runs one export per
  project, and the snapshot caches for 30 seconds.
- An optional Dolt provisioner in [`lib/dolt-sync.ts`](lib/dolt-sync.ts) creates
  `.beads` stubs for databases on a Dolt SQL server. It does not change bead
  data itself.
- The UI was designed in **Claude Design** and rebuilt with Next.js and
  shadcn/Tailwind. The original export and a screen/token map live in
  [`design/ui-export/`](design/ui-export/).

### Backlog and attribution

- **Backlog** maps to beads' built-in `deferred` status. **Ready** means open and
  unblocked. Dragging between columns runs `bd update --status` or `bd close`.
- Beads has no human-versus-agent flag, so the UI stamps its own writes with a
  configured human actor (`BEADS_ACTOR`). Anyone in the human allowlist renders
  as 👤, and everyone else renders as 🤖.
- **Archive** is `bd close` plus an `archived` label, which is reversible.
  **Delete** is `bd delete`.

## Run it

**Prerequisites:** Node 20+ and npm. For live data you also need the
[`bd`](https://github.com/gastownhall/beads) binary on your `PATH` and a
directory with a `.beads` repo (`bd init`). Without `bd`, the app still starts
and asks you to add a project.

```bash
npm install
npm run dev            # http://localhost:3000
```

Run from a directory that contains a `.beads` repo, or point Settings at one.
Override the repo with `BEADS_REPO=/path/to/project` and the binary with
`BD_BIN=/path/to/bd`.

Set the human actor and allowlist, poll interval, theme and time format in
**Settings**. Those settings live under your OS config directory, not in beads.

### Dolt projects (optional)

If you run a Dolt SQL server, set `SCOTTY_DOLT_HOST` to provision one project per
database. `bds` writes a `.beads` stub for each database and registers it in the
home dashboard's project switcher. The variable is the on/off switch.

| Variable | Default | Purpose |
| --- | --- | --- |
| `SCOTTY_DOLT_HOST` | unset | Enables provisioning. Empty means `host.docker.internal`. |
| `SCOTTY_DOLT_PORT` | `3307` | Dolt SQL server port. |
| `SCOTTY_DOLT_USER` | `root` | Dolt SQL user. |
| `SCOTTY_DOLT_PASSWORD` | `BEADS_DOLT_PASSWORD` | Dolt SQL password. |
| `SCOTTY_PROJECTS_DIR` | config dir `/dolt-projects` | Where the stubs are written. |
| `SCOTTY_SYNC_SECONDS` | `300` | How often to rescan databases. |

## Install globally

Install once from a clone, then run `scotty` (or `bead-me-up-scotty`) from **any**
directory. It starts the production server on a free port (default 3000) and
opens your browser. Run it from a folder that has a `.beads` repo to jump
straight to that project. Otherwise you land on the home dashboard. Requires Node
20+.

Flags: `-p, --port <n>` · `--host <h>` · `--no-open` · `--help`.

**Recommended — `npm link` (keep the clone):**

```bash
git clone https://github.com/nicnic-cc/bds.git bds
cd bds
npm ci
npm run build
npm link
scotty                 # from anywhere
```

The global command is a symlink to the clone, so keep it on disk and re-run
`npm run build` after pulling changes. Uninstall:
`npm rm -g bead-me-up-scotty`.

**Alternative — global copy (the clone can be deleted):**

```bash
git clone https://github.com/nicnic-cc/bds.git bds
cd bds
npm ci
rm -rf .next           # ensure a clean build (only the prod build is shipped)
npm run build
npm install -g .
scotty                 # from anywhere; the clone can now be deleted
```

To update, rebuild and re-run `npm install -g .`. If that hits a permissions
error, use a user-owned npm prefix: `npm config set prefix ~/.npm-global` and add
`~/.npm-global/bin` to your `PATH`.

## Docker

```bash
docker build -t bds .
docker run -p 3000:3000 bds      # → http://localhost:3000
```

> The build runs `npm ci`, which needs the committed `package-lock.json` for
> reproducible installs. The lockfile is tracked in the repo, so a clean clone
> builds without a prior `npm install`.

The image includes the `bd` CLI, so real data works out of the box. Mount your
project directory and point `BEADS_REPO` at it:

```bash
BEADS_REPO=/path/to/project
docker run -d -p 3000:3000 \
  --name bds \
  -v $BEADS_REPO:/data \
  -e BEADS_REPO=/data \
  bds
```

The container runs as a non-root `nextjs` user with `HOME=/home/nextjs` and
`XDG_CONFIG_HOME=/home/nextjs/.config`, so `bd` and app settings have a valid
runtime config directory. On Linux, if `bd` fails with permission errors writing
to the mounted `.beads` directory, run as your host user:
`--user $(id -u):$(id -g)`. The config dirs are world-writable, so settings keep
working that way.

Settings live inside the container, so they are lost when it is recreated.
Bind-mount the config dir to keep them:

```bash
-v "$HOME/.config/bead-me-up-scotty:/home/nextjs/.config/bead-me-up-scotty"
```

Container limitations:

- The image has no `git`, so Dolt remote sync (`refs/dolt/data`) and `bd init`
  do not work inside it. Run those on the host. UI edits (create, update, close)
  work fine, but they will not auto-push until you sync from the host.
- The bundled `bd` version is pinned in the Dockerfile (`ARG BD_VERSION`).
  Override it with `--build-arg BD_VERSION=<version>` to match your host.
- Opening the container at `http://localhost:3000` or by IP works as-is. To use
  a hostname, pass `-e SCOTTY_ALLOWED_HOSTS=<name>`. See
  [Opening bds by a hostname](#opening-bds-by-a-hostname).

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

Set `SCOTTY_READ_ONLY=1` (or `true`) when launching `bds` to make read-only the
default for new browser sessions. A browser can explicitly override that default
from the banner. This is a local viewing preference, not a permissions system.
Project write requests are rejected by the server while the requesting browser
is read-only. Application settings remain available.

## Opening bds by a hostname

`bds` only answers browsers that address it as `localhost` (or `*.localhost`)
or by an IP address such as `127.0.0.1` or `192.168.1.20`. Requests that arrive
under any other hostname, and writes sent from another website, are refused.
This stops web pages you visit from changing your beads or reading them through
DNS rebinding.

If you reach `bds` through a LAN name (`mybox.local`) or a reverse-proxy domain,
allow it explicitly:

```bash
SCOTTY_ALLOWED_HOSTS=mybox.local,tracker.example.com scotty
```

`SCOTTY_ALLOWED_HOSTS=*` accepts any hostname. That turns off the DNS-rebinding
protection, so only use it when something else (a reverse proxy, a private
network) decides who can reach `bds`. Writes sent from other websites are still
refused even with `*`. To accept writes from a proxy's address, list that name
explicitly. Each refusal explains which setting would allow it, both in the
browser and once in the terminal running `bds`.

Scripts and tools that call the API at `localhost` or an IP address are
unaffected. Only browser requests carry the `Origin` header that the cross-site
check looks at.

## Install as an app (PWA)

`bds` ships a web app manifest and 192 and 512 pixel icons, so a browser can
install it as a standalone window. There is no service worker and no offline
mode. An installed `bds` still needs the server.

Install needs a secure origin. Open `bds` at `http://localhost:<port>` on the
machine running it, or through an HTTPS reverse proxy. A plain HTTP address on
the LAN is not a secure origin, so browsers do not offer install.

Behind a reverse proxy, keep the browser's `Host` header and send
`X-Forwarded-Proto: https`. Start `bds` with the public hostname:

```bash
SCOTTY_ALLOWED_HOSTS=tracker.example.com scotty
```

The app has no authentication. Anyone who reaches the URL can read and write
your beads or browse the server filesystem through the folder picker. Put an
access gate at the proxy before sharing it. `BEADS_FS_ROOT` narrows the folder
picker only, and `SCOTTY_READ_ONLY` is a viewing preference, not access control.

On iOS, use Share → Add to Home Screen.

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind v4 · shadcn/ui ·
TanStack Query (polling and optimistic drag-and-drop) · dnd-kit (board) ·
@xyflow/react (dependency graph) · Zod (validates `bd` output *and* forms).

## Project layout

```
app/                    # pages and API route handlers
  api/home/route.ts     # home dashboard snapshot: due beads and merged activity
  api/p/[projectId]/beads/**   # list, create, update, status, comments, deps, archive, stream
lib/
  bd.ts                 # the bd CLI bridge (execFile and JSON envelope)
  store.ts              # storage interface over the bd CLI
  home.ts               # home snapshot: due rows, merged activity, 30s cache
  schema.ts             # Zod schemas and types (bd data model)
  beads-view.ts         # pure view-model helpers
  config.ts             # local settings and project registry
  dolt-sync.ts          # optional Dolt project provisioning
components/             # board, list, drawer, views, settings, home dashboard
```

## Verify

```bash
npm run build         # typecheck and production build
npm run lint          # eslint
```

The Playwright scripts in `scripts/` run against a server set by
`SCOTTY_TEST_URL`. See the comment at the top of each script.

## Security

Please report vulnerabilities privately, not in a public issue. See
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)

`bds` is a fork of
[Bead Me Up Scotty](https://github.com/brendan-appstart/bead-me-up-scotty)
by Brendan.
