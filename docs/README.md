# bds docs

These pages cover running bds. The README covers what the app does.

- [Install](install.md): Docker and compose, an external Dolt server, HTTPS,
  backups, the PWA
- [How it works](how-it-works.md): discovery, the bd bridge, the change feed
  and sessions

Every environment variable, with its default, is in
[`.env.example`](../.env.example).

## Decisions

- 2026-12-07 (user): the README is a product page. Operator detail lives here.
- 2026-12-07 (assistant): settings live in `.env.example`, not a copied table.
- 2026-12-07 (assistant): screenshots live in `assets/screenshots/`.
