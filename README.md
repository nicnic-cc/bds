<div align="center">

<img src="public/icons/icon-192.png" alt="bds" width="88" height="88">

<h1>bds</h1>

<p>
  <b>A self-hosted, single-operator web UI for <a href="https://github.com/gastownhall/beads">Beads</a></b>, Steve Yegge's
  graph-based issue tracker for AI coding agents.<br/>
  <i>One container, one external Dolt server, one password.</i>
</p>

<p>
  <img src="assets/screenshots/home.png" alt="bds home dashboard with due deferred beads and a cross-project activity feed" width="100%">
</p>

</div>

`bds` is a web board for [Beads](https://github.com/gastownhall/beads) (`bd`),
the distributed graph issue tracker. Beads ships a CLI but no visual UI that
also creates work. `bds` gives one operator a graph-aware board on top of a
tracker built for AI agents.

A project is a database on one Dolt SQL server. `bds` runs as one container. It
discovers the databases on the server. It reads and writes beads through the
`bd` CLI. It keeps its own config and attachments under `BDS_DATA_DIR`.

## At a glance

- **Board and list:** five columns, drag to change status, full-text search and
  filters
- **Graph:** an interactive dependency graph, drag from one bead to another to
  connect them
- **Epics and Focus:** live child progress, and a Focus view for current work
- **Insights:** throughput, cycle time and work-in-progress limits, split by
  human and agent
- **Agents:** Activity and Needs You, read from the database events table
- Self-hosting: one container, one external Dolt server, one password, a PWA

## Features

### Board and list

<p align="center">
  <img src="assets/screenshots/board.png" alt="bds board with Backlog, Ready, In Progress, Blocked and Done columns" width="100%" />
</p>

- Five columns: Backlog, Ready, In Progress, Blocked and Done.
- Drag a card to change status, or use the keyboard.
- Filter by type, priority and origin. Search the full text.
- Hide or show archived beads.
- **List** shows the same columns as rows, which helps with a longer queue.
- **Home** gathers the due deferred beads and one activity feed from every
  project.

### Editing and detail

<p align="center">
  <img src="assets/screenshots/detail.png" alt="Bead detail drawer with inline editing, dependencies and comments" width="100%" />
</p>

- Create tasks and epics with type, priority, description, assignee, labels,
  parent epic and start-in-backlog.
- Edit status and priority inline.
- The drawer shows typed dependencies and comments. A strip gathers links and
  attachments.
- **Archive** is a reversible `bd close` plus an `archived` label. **Delete**
  runs `bd delete` after a confirm.
- The UI marks each bead and comment with 👤 or 🤖, based on a configurable
  human allowlist. It stamps its own writes with the session actor.

### Graph

<p align="center">
  <img src="assets/screenshots/graph.png" alt="Interactive dependency graph" width="100%" />
</p>

The graph shows each dependency as a line between beads. Drag from one node to
another to add a dependency.

### Epics and Focus

<p align="center">
  <img src="assets/screenshots/focus.png" alt="Focus view with In flight, Blocked and Next up columns" width="100%" />
</p>

- Epics show a live progress bar of closed children over the total. Each epic
  expands to its child list, and you can add a child to it.
- **Focus** shows current work in three columns: In flight, Blocked and Next up.
  Group by assignee, and optionally show recent completions.
- Set `BDS_LANE_PREFIX=ctx:` to turn labels such as `ctx:frontend` into lane
  filters.
- Board is the default view. Settings can make Focus the default for a project.

### Insights and history

<p align="center">
  <img src="assets/screenshots/insights.png" alt="Insights page with throughput, created vs closed, cycle time and aging work" width="100%" />
</p>

- Insights charts throughput, created against closed, cycle time, aging work
  and work-in-progress limits. It can split each one by human and agent.
- Activity lists the newest human and agent actions from the database `events`
  table.
- Needs You lists the beads an agent flagged for a decision. Each has a reply
  box and a human approval gate.

### Keyboard and viewing

- `n` new, `/` search, `?` shortcuts, `Cmd/Ctrl+K` palette.
- `Esc` closes the drawer or dialog. `G` sequences jump between views.
- **Read-only mode** hides write controls for the current browser session.
  `BDS_READ_ONLY=1` makes it the default for new sessions. This is a viewing
  preference. It does not control access. The server refuses project writes
  while the browser is read-only.

### Self-hosting and apps

<p align="center">
  <img src="assets/screenshots/mobile.png" alt="The bds home dashboard on a phone" width="320" />
</p>

- The app runs as one container against one external Dolt SQL server. Run one
  `bds` instance only. The config cache and change feed live in the process.
- Discovery lists each beads database on the server as a project.
- Sign in with a password, a trusted proxy header, or no login in development
  mode.
- Settings cover the connection target, bd and schema versions, actor,
  allowlist, poll interval, theme, time format and logout.
- Install it as a PWA. There is no service worker and no offline mode.

## How it works

- A project is a database that carries a beads `metadata` table. Discovery runs
  `SHOW DATABASES`, then reads `metadata._project_id`.
- The app reads and writes every bead through the `bd` CLI, so it adds no
  schema of its own. `bd` runs from generated `.beads` descriptors under
  `BDS_DATA_DIR`.
- While a browser subscribes to a project, the app polls one cheap database
  fingerprint. A write through `bds` emits an update at once.
- The app issues HMAC-signed session cookies, so it needs no session store.
  `proxy.ts` checks them, along with the Host and Origin, at one choke point.

Read more in [`docs/how-it-works.md`](docs/how-it-works.md).

## Running it

<p align="center">
  <img src="assets/screenshots/login.png" alt="The bds login page" width="360" />
</p>

Docker, compose, an external Dolt server, HTTPS, backups and the PWA are in
[`docs/install.md`](docs/install.md). The quick version: copy
[`.env.example`](.env.example) to `.env`, fill in the four required values, and
run `docker compose up -d`.

## Development

Checks, the test scripts and the fixture server are in
[`.agents/dev.md`](.agents/dev.md). There is no CI.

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
