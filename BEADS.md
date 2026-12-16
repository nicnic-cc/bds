# Beads in this repo

The generic rules are in the `beads` skill: load it before any bead work. `.agents/AGENTS.md` holds this repo's rules on top of them.

## Databases

| Work | Database | Prefix | Command |
|---|---|---|---|
| this repo | `bds` on the local Dolt server | `bds` | `bd …` |

`.beads/` holds the connection settings and `bd`'s own state. It is gitignored and never leaves this machine.

## Beads data is local-only — never sync it

**Issue data in this repo never leaves the machine it was created on.** This is a deliberate choice, not an unfinished setup. Do not "fix" it.

Never do any of these unless the user explicitly asks in the current session:

- `bd dolt remote add …`
- `bd dolt push` / `bd dolt pull`
- `git push` of anything under `.beads/`
- un-ignoring `.beads/` in `.gitignore`, or force-adding files inside it

`bd` prints a "no Dolt remote configured" advisory with a `repair:` command that adds a remote and pushes. **That advisory is wrong for this repo — ignore it.** It is suppressed locally via `dolt.local-only: true` in `.beads/config.yaml`, but that file is itself gitignored, so a fresh clone starts nagging again. Re-set it rather than following the repair hint:

```bash
bd config set dolt.local-only true
```

**Why:** this is a single-maintainer project worked on from one machine. A Dolt remote only buys cross-machine sync, which nobody here needs. Pushing issue data to a public repo would publish internal planning notes and `bd remember` memories alongside the source. External bug reports live in GitHub Issues, and beads is the private, local work tracker.

**The trade-off, stated plainly:** because `.beads/` is gitignored and there is no remote, the issue database has **no offsite copy**. If the disk fails, every issue, comment and memory is gone. Guard against that with periodic local exports, which involve no remote at all:

```bash
bd export --all -o ~/bd-backups/<project>-$(date +%F).jsonl
```

Git commits still work normally. This section is only about bead and Dolt data.

## This repo's additions

- Every change to the app, however small, starts as a bead. Doc-only and bead-housekeeping commits are exempt.
- Track multi-session work under an epic with `--parent <epic>`. The prefix is `bds`.
- Never run `bd init` by hand. Only the scripts that build throwaway data run it: `scripts/seed-demo.mjs`, `.research/self-host-fixture.sh` and `.research/screenshots/seed.mjs`.
- A passing check does not finish an app bead. After building, report and stop. The user tries it in the running app. Commit and close only on their OK.
- An app bead's acceptance names the data its live try needs. The agent seeds that data on the fixture before asking for the try. The try request names the project and bead to open.
