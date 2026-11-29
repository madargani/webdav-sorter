# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS base

# ---- deps: install all workspace dependencies ----
FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci

# ---- build: build the web frontend ----
FROM deps AS build
COPY web/ web/
COPY server/ server/
RUN npm run build --workspace web

# ---- runtime ----
FROM base AS runtime
ENV NODE_ENV=production \
    PORT=3001 \
    THUMB_DIR=/data/.cache/thumbs
WORKDIR /app

# sharp ships prebuilt binaries for linux-x64/arm64 glibc, so no build
# toolchain is needed — but this also makes the image resilient if npm
# ever falls back to compiling from source.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      python3 make g++ \
 && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev

COPY --from=build /app/web/dist web/dist
COPY server/src server/src

# Thumbnail cache
RUN mkdir -p /data/.cache/thumbs
VOLUME /data

EXPOSE 3001
USER node
CMD ["node", "server/src/index.js"]
