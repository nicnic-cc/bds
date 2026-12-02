# ── bd: download prebuilt beads CLI from GitHub releases ───────────────────
# bd uses embedded Dolt (CGO), so the prebuilt Linux binary is glibc-linked.
# All stages share Node's Debian slim base for layer reuse and glibc compatibility.
# Release filenames use Docker's TARGETARCH values (amd64/arm64) verbatim.
ARG BD_VERSION=1.1.0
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

# next.config.ts reads git for build metadata; git is unavailable in the
# container, but it falls back gracefully (badge hides). Override via build args
# if you want the badge to show a specific build/sha.
ARG BUILD_NUMBER=""
ARG BUILD_SHA=""

# Standalone output is opt-in (see next.config.ts) so local `next start` flows
# keep the default output.
ENV NEXT_STANDALONE=1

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

# Run as a non-root user for security and give bd a real home/config dir.
# The home/config dirs are world-writable so `docker run --user <uid>:<gid>`
# (the README's fix for mounted-volume permission errors) can still write app
# settings and bd state — Debian's HOME_MODE 0700 would otherwise block any
# uid other than 1001 from even traversing /home/nextjs.
RUN groupadd --system --gid 1001 nodejs \
 && useradd --system --uid 1001 --gid nodejs --create-home --home-dir /home/nextjs nextjs \
 && mkdir -p /home/nextjs/.config \
 && chown -R nextjs:nodejs /home/nextjs \
 && chmod 0777 /home/nextjs /home/nextjs/.config

# Copy the standalone server, static assets, and public files.
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

# Copy the prebuilt bd CLI into the image
COPY --from=bd --chown=nextjs:nodejs /usr/local/bin/bd /usr/local/bin/bd

USER nextjs

EXPOSE 3000

CMD ["node", "server.js"]
