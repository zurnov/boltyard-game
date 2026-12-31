# BOLTYARD — one container: the built game client and the game server on ONE port (Stage 8).
#   npm run docker:build      (docker build -t boltyard .)
#   npm run docker:run        (docker run --rm -p 8080:8080 boltyard)
# Settings come from the environment — see README "Deploy". Building for an x86 host from
# an Apple-silicon Mac: docker build --platform linux/amd64 -t boltyard .

# ---- build: dev dependencies, client build, server bundle, precompressed assets
FROM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
# Issue #45: CHANGELOG.md's newest section is bundled as the garage's "What's new". scripts/build-info.ts
# and changelog.ts are loaded by Node's own TypeScript support (Node 22.18 or newer). There is no
# .git here, so the build id reads "nogit <date>"; the sim fingerprint comes from the files.
COPY index.html vite.config.ts tsconfig.json tsconfig.sim.json tsconfig.node.json CHANGELOG.md ./
COPY src ./src
# Stage 11: built scenery models + manifest (npm run build:assets output; Vite copies public/ to dist/)
COPY public ./public
COPY server ./server
COPY scripts/build-server.mjs scripts/sourceMaps.ts scripts/precompress.mjs scripts/build-info.ts scripts/changelog.ts ./scripts/
RUN npm run build:deploy

# ---- run: Node + two folders. The server bundle contains everything it imports (game
# sim, ws, physics), so no node_modules at all are installed here.
FROM node:22-alpine
# Heap cap: one 5v5 room keeps ~70 MB live; the cap makes V8 collect before it grows
# toward the host's limit (fits a 512 MB machine with room to spare).
# ROOM_WORKERS=0 (issue #53): every match on the main thread, as a small container wants: a match in
# a worker thread of its own costs about 60 MB more memory (its own heap and Rapier). On a host with
# cores and memory to spare, run with -e ROOM_WORKERS=<cores - 1> (no extra flag: the container does
# not run node --permission). README "Capacity".
ENV NODE_ENV=production \
    NODE_OPTIONS=--max-old-space-size=320 \
    ROOM_WORKERS=0 \
    PORT=8080 \
    HOST=0.0.0.0 \
    DATA_DIR=/data
WORKDIR /app
COPY --from=build --chown=node:node /src/dist ./dist
COPY --from=build --chown=node:node /src/dist-server ./dist-server
# Pilot accounts: /data/boltyard.db (SQLite via the built-in node:sqlite, Node 22.13 or newer) and a
# snapshot per day in /data/backups (BACKUP_DAYS, 14). Mount a named volume here so they survive a
# new image (docker run -v boltyard-data:/data …); copy /data/backups off the host.
RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]
USER node
EXPOSE 8080
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/healthz" || exit 1
CMD ["node", "dist-server/serve.mjs"]
