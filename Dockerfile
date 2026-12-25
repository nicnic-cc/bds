# ── bd: download prebuilt beads CLI from GitHub releases ───────────────────
# bd uses embedded Dolt (CGO), so the prebuilt Linux binary is glibc-linked.
# All stages share Node's Debian slim base for layer reuse and glibc compatibility.
# Release filenames use Docker's TARGETARCH values (amd64/arm64) verbatim.
ARG BD_VERSION=1.4.2
ARG NODE_VERSION=26.4.0
FROM node:${NODE_VERSION}-slim AS bd
ARG BD_VERSION
ARG TARGETARCH
ADD https://github.com/gastownhall/beads/releases/download/v${BD_VERSION}/beads_${BD_VERSION}_linux_${TARGETARCH}.tar.gz /tmp/bd.tar.gz
RUN tar -xzf /tmp/bd.tar.gz -C /tmp && mv /tmp/bd /usr/local/bin/bd

# ── Builder: install deps and build the Next.js app ──────────────────────────
FROM node:${NODE_VERSION}-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# next.config.ts reads git for the build SHA; git is unavailable in the
# container, but it falls back to empty (the badge hides). Override via the
# BUILD_SHA build arg to make the badge show the commit.
ARG BUILD_SHA=""

# Standalone output is opt-in (see next.config.ts) so local `next start` flows
# keep the default output.
ENV NEXT_STANDALONE=1

# The CLI prints a telemetry notice and sends anonymous usage data. This image
# should make no outbound call it does not need, and the notice pollutes the
# build log.
ENV NEXT_TELEMETRY_DISABLED=1

RUN npm run build

# ── Runner: minimal image with standalone output + bd ───────────────────────
# Debian slim (not Alpine) because the prebuilt bd binary is glibc-linked.
FROM node:${NODE_VERSION}-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV HOME=/home/nextjs
ENV XDG_CONFIG_HOME=/home/nextjs/.config
# The app writes config, attachments and generated workspace descriptors here.
# Compose mounts a named volume at this path.
ENV BDS_DATA_DIR=/data
# bd sends anonymous usage metrics unless told not to, and this image makes no
# outbound call it does not need.
ENV BD_DISABLE_METRICS=1

# Run as a non-root user and give bd a real home/config dir. Compose starts the
# image as `nextjs`, so home and data stay owned by it. A bind-mounted /data
# must be writable by uid 1001; the README covers that.
RUN groupadd --system --gid 1001 nodejs \
 && useradd --system --uid 1001 --gid nodejs --create-home --home-dir /home/nextjs nextjs \
 && mkdir -p /home/nextjs/.config /data \
 && chown -R nextjs:nodejs /home/nextjs /data

# Copy the standalone server, static assets, and public files.
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

# Copy the prebuilt bd CLI into the image
COPY --from=bd --chown=nextjs:nodejs /usr/local/bin/bd /usr/local/bin/bd

USER nextjs

EXPOSE 3000

# Liveness: the process answers. Dolt outages belong to /api/readyz, not here,
# so the runtime does not restart a healthy container during a Dolt restart.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
