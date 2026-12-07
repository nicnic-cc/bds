# Agent Instructions

## Communication

- Use English for documentation and code comments.
- Challenge proposals when you have a better alternative.

## Project Context

- bds is a self-hosted, single-operator web UI for [Beads](https://github.com/gastownhall/beads). One container talks to one external Dolt SQL server through the `bd` CLI.
- HTTP facts live in code: routes in `app/api/`, shapes in `lib/schema.ts`, environment variables in `lib/env.ts`.
- A project is a database on the Dolt server. There is no local folder mode.

## Code Standards

- No compatibility is kept for the old local mode, config or URLs.
- Docs answer why, and code says what. Link to the source instead of copying versions, routes, dependencies or defaults.
- Comments explain why, never what the code shows.

## Verification

Run the checks for what you touched. See `.agents/dev.md` for the commands:

- `npm ci`
- `npm run lint`
- `npm run build`
- The Playwright scripts your change touches.

There is no CI.

## Agent skills

### Beads

Work is tracked with `bd` in a local, Dolt-backed database. Load the `beads` skill, then read `BEADS.md` for this repo's rules.

### Setup and releases

`.agents/dev.md` covers setup and checks. `.agents/releasing.md` covers releases and their decisions. Why-notes: `.agents/notes/`.

## Fork rules

- bds is a full fork of [Bead Me Up Scotty](https://github.com/brendan-appstart/bead-me-up-scotty), rebuilt around self-hosted Dolt. Nothing is taken from the source project: no rebases, merges or patch imports.
- Keep fork changes in new files where possible.
- Multi-session work is tracked with beads (`bd`, prefix `bds`). Load the `beads` skill, then read `BEADS.md`. Never run `bd init`.
- Never put a bead id in a commit subject or body. The bead, its results comment and the pull request carry the link.
