# Install

`bds` runs as one container against one Dolt SQL server. The compose file in
the repo starts both. If you already run an external Dolt server, point the app
at it and skip the bundled service. Run one `bds` instance only. The config
cache and change feed live in the process.

## Before you start

- Docker with the Compose plugin.
- A host with `git` and the [`bd`](https://github.com/gastownhall/beads) CLI to
  create projects. Project creation stays out of band.
- A DNS name and a TLS-terminating reverse proxy for anything beyond a local
  trial. See [Reverse proxy](#reverse-proxy).

## Bundled Dolt

### 1. Configure

```bash
cp .env.example .env
```

Fill in `DOLT_PASSWORD`, `BDS_PASSWORD`, `BDS_SESSION_SECRET` and `BDS_HOST`.
Generate the session secret with `openssl rand -base64 32`.

### 2. Create the Dolt user

The Dolt image ships only a local `root` account. Create the `bds` user before
the app starts. Use the same password as `.env`:

```bash
docker compose up -d dolt

docker compose exec dolt dolt sql \
  -q "CREATE USER 'bds'@'%' IDENTIFIED BY '<DOLT_PASSWORD>';"

docker compose exec dolt dolt sql \
  -q "GRANT ALL PRIVILEGES ON *.* TO 'bds'@'%';"
```

The global grant covers databases you create later. The Dolt healthcheck logs
in as `bds`, so bds starts only after this step succeeds.

### 3. Start bds

```bash
docker compose up -d
```

The app answers on port 3000. Open `http://localhost:3000` and sign in with
`BDS_PASSWORD`. A request through a proxy must use `BDS_HOST` as its hostname.

![The bds login page](../assets/screenshots/login.png)

### 4. Create a project

A project is a database that carries a beads `metadata` table. Create one on a
host with `git` and `bd`. The compose Dolt port is not published by default.
Uncomment the loopback mapping in `compose.yaml` for this step:

```yaml
    ports:
      - "127.0.0.1:13306:3307"
```

Use the `bds` user, not `root`. The Dolt image's root account accepts only
local connections, and the published port reaches the container from the host.

```bash
BEADS_DOLT_PASSWORD='<DOLT_PASSWORD>' bd init --server --external \
  --server-host 127.0.0.1 --server-port 13306 \
  --server-user bds --prefix my-project
```

Refresh the project list in the UI. The new database appears after discovery
runs. Remove the port mapping when you finish, or keep it on loopback.

## External Dolt

Run the same two `CREATE USER` and `GRANT` statements against your Dolt server
with its own client. The app user needs access to every beads database and the
right to write to them.

The bundled Compose Dolt runs with usage metrics off. Your own server sends them
until you turn them off. Run this as the user that runs the server, then restart
it:

```bash
dolt config --global --add metrics.disabled true
```

Set these variables for the `bds` container:

```yaml
    environment:
      BDS_DOLT_HOST: host.docker.internal
      BDS_DOLT_PORT: "3307"
      BDS_DOLT_USER: bds
      BEADS_DOLT_PASSWORD: ${DOLT_PASSWORD}
    extra_hosts:
      - "host.docker.internal:host-gateway"
```

`host.docker.internal` reaches the VM that runs Docker. Use the server's
hostname when Dolt runs on another machine. When you use this path, remove the
`dolt` service and the `depends_on` entry from `compose.yaml`.

If the app and Dolt are on different hosts, set `BDS_DOLT_TLS=1` and terminate
Dolt TLS with a certificate the app trusts. Test the pair before you expose it.
Do not publish the Dolt port to an untrusted network.

## Reverse proxy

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
answering `localhost` and IP addresses. Set `BDS_PUBLIC_URL=https://bds.example.com`
when the proxy's `X-Forwarded-Proto` header is not enough to make the session
cookie `Secure`. Subpath hosting is not supported. Serve the app at the root of
its hostname.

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
401 without a session.

The app serves `/api/healthz` for liveness and `/api/readyz` for readiness.
`healthz` is always 200 while the process runs. `readyz` returns 503 when Dolt
or the `bd` binary is unavailable.

## Data directory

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
there instead, make it writable by uid 1001, the container's `nextjs` user:

```bash
sudo install -d -o 1001 -g 1001 /srv/bds/data
```

## Backups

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

To restore, extract both volumes and run `docker compose up -d`. The app
rebuilds the descriptors on boot, so a restored `workspaces/` is not needed.

With an external Dolt server, back up its data directory or database dumps on
that host instead of the `dolt-data` volume.

## Upgrade the bundled Dolt

A newer `bd` in the bds image can refuse an older Dolt server. So a bds release
can raise the `dolt` image tag in `compose.yaml`.

A Dolt upgrade rewrites the store, and you cannot undo it. Before you pull the
new image, take the volume backup from Backups above:

```bash
docker compose pull dolt
docker compose up -d
```

If a project then says that its beads database needs a one-time upgrade, `bd`
must migrate that database. To roll back, restore the backup and go back to the
old image tag.

## Install as an app (PWA)

`bds` ships a web app manifest and 192 and 512 pixel icons, so a browser can
install it as a standalone window. There is no service worker and no offline
mode. An installed `bds` still needs the server.

Install needs a secure origin. Open `bds` through the HTTPS reverse proxy.
`http://localhost:3000` also counts on the machine that runs the container. A
plain HTTP address on the LAN does not, so browsers do not offer install there.

On iOS, use Share → Add to Home Screen.
