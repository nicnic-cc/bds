# Security policy

`bds` is a self-hosted web UI for Beads. One operator signs in with one password.
The app runs as one container against one external Dolt SQL server. It reads and
writes beads through the `bd` CLI and serves a small HTTP API.

A bug that lets someone bypass the login, reach the API without a session,
escape the attachment root, run a command through `bd`, or read a secret is a
security issue. We want to hear about it.

## Supported versions

Security fixes go into the latest release only. Upgrade to the
[latest stable release](https://github.com/nicnic-cc/bds/releases/latest)
before reporting, if you can.

| Version | Supported |
| ------- | --------- |
| Latest release | Yes |
| Older releases | No |

## Reporting a vulnerability

**Please don't open a public issue, pull request or discussion for a
vulnerability.**

Report it privately through GitHub instead:
[**Report a vulnerability**](https://github.com/nicnic-cc/bds/security/advisories/new)
(the *Security* tab, then *Report a vulnerability*). Only the maintainers can
see the report.

These help us reproduce it quickly:

- the bds version and how you deployed it (Docker Compose or a source build)
- your `bd` version, Dolt version and operating system
- the deployment shape: the reverse proxy in front of bds, whether Dolt is on
  the same host, and the auth mode (`password`, `proxy` or `none`)
- the steps or a proof of concept, and what an attacker gains

You should get a reply within a week. Once a fix ships, we publish a GitHub
security advisory and credit you, unless you'd rather stay anonymous.

## Scope

In scope: anything that crosses a boundary `bds` is meant to keep. Examples:

- authentication bypass, or an API route reachable without a session
- a forged or replayed session cookie
- proxy mode trusting `X-Forwarded-User` without the shared secret
- cross-site writes or DNS-rebinding requests reaching the API
- path traversal through attachments or a project id
- command or argument injection into `bd` or another process the app runs
- a password, session secret or Dolt credential written to a log or an error
  response

Out of scope:

- a deployment that deliberately removes a protection, such as
  `BDS_AUTH_MODE=none`, `BDS_ALLOWED_HOSTS=*` with nothing else controlling
  access, or Dolt exposed to an untrusted network
- multiple bds replicas or multi-user access. Both are unsupported.
- a leaked `.env`, volume or Dolt credential on the host. Protect those at the
  host level.
- read-only mode. It is a viewing preference, not access control.
- vulnerabilities in `bd`, Dolt or the Dolt image. Report those to their
  projects.

## Hardening the deployment

The supported deployment is one `bds` container plus one Dolt server. To run it
safely:

- Set `BDS_AUTH_MODE=password` or `proxy`. Never use `none` on a shared network.
- Terminate TLS at a reverse proxy. Send `X-Forwarded-Proto: https`, so the
  session cookie is `Secure`.
- Do not publish the Dolt port. Keep it on the compose network, or on loopback
  for the out-of-band project step.
- Back up the Dolt volume and `BDS_DATA_DIR`, and restrict who can read them.
- Keep `bd` and Dolt pinned and updated by hand. This fork tracks upstream
  security fixes itself.
