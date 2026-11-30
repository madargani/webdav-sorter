# syntax=docker/dockerfile:1

# Stage 1 — build the SPA. Vite/esbuild/Tailwind stay here; they never
# reach the runtime image.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/package.json
COPY web/package.json web/package.json
RUN npm ci
COPY server server
COPY web web
RUN npm run build

# Stage 2 — runtime: the proxy plus the built SPA it now serves.
FROM node:22-slim
WORKDIR /app
# Video tooling (issue #19): the proxy extracts Poster Frames server-side
# via ffmpeg/ffprobe; a standard deployment must need no extra steps.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    PORT=3001 \
    THUMB_DIR=/data/thumbs
COPY package.json package-lock.json ./
COPY server/package.json server/package.json
COPY web/package.json web/package.json
# Server workspace only: sharp (prebuilt, glibc) is the sole runtime dep.
RUN npm ci --omit=dev --workspace server
COPY server/src server/src
COPY --from=build /app/web/dist web/dist
VOLUME /data/thumbs
EXPOSE 3001
# Plain node, PID 1: NODE_EXTRA_CA_CERTS / NODE_OPTIONS are read at
# process start, so `docker run -e` wiring just works.
CMD ["node", "server/src/index.js"]
