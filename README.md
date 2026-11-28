# WebDAV Sorter

Sort photos living on any WebDAV server into destination folders via a
swipe-style UI. Single-user, self-hosted, stateless backend proxy.

- `GLOSSARY.md` — canonical domain language (Sortie, Move, Skip, Conflict…)
- `docs/adr/` — architecture decisions (start with 0001: why a proxy)

## Architecture

Node.js backend proxy (`server/`) + React frontend (`web/`). The browser
never talks to the WebDAV server directly — the proxy forwards PROPFIND /
GET / MOVE and generates server-side thumbnails (sharp). Credentials are
passed through per request and never stored.

## Development

```sh
npm install
npm run dev:server   # proxy on :3001
npm run dev:web      # vite on :5173, proxies /dav and /thumb to :3001
```

### TLS / custom CA certificates

The proxy verifies HTTPS WebDAV servers with Node's bundled Mozilla CA
store, not your OS trust store. Two opt-in escapes:

```sh
# Private/internal CA — adds your CA on top of the bundled store (preferred)
NODE_EXTRA_CA_CERTS=/path/to/internal-ca.pem npm run dev:server

# Use the OS system trust store instead of the bundled one (corporate proxies)
NODE_OPTIONS=--use-openssl-ca npm run dev:server
```

Both apply equally to `npm start` in production. They configure the
proxy's outbound requests to the WebDAV server (`/dav`, `/thumb`); the
browser side needs nothing. `NODE_EXTRA_CA_CERTS` is read at process
start, so it must be set by the shell (or a wrapper that re-execs the
server), not loaded from a dotenv file.

### Local WebDAV server

A reproducible WebDAV server with seed photos lives in `docker-compose.yml`
(rclone, pinned to `rclone/rclone:1.68.1`). It is a real server, not a mock:
`MOVE` and `Overwrite: F` behave as the app expects.

```sh
docker compose up -d     # start, http://localhost:8080
docker compose down -v   # stop and remove the stack
```

- URL: `http://localhost:8080/` (WebDAV root; source folder is `/photos/`)
- Credentials: `dev` / `devpass`
- Port override: `WEBDAV_PORT=8081 docker compose up -d`
- The host folder `devdata/` is bind-mounted read/write, so `MOVE`s are
  visible on disk.

Seed layout under `devdata/photos/`:

```
photos/
  IMG_0001.jpg      real JPEG
  IMG_0002.png      real PNG
  IMG_0003.webp     real WebP
  IMG_0004.heic     HEIC placeholder (format-routing case)
  IMG_0005.dng      RAW placeholder — no-preview card
  notes.txt         non-photo, for filter verification
  keep/             existing destination
  trips/            existing destination
    IMG_0101.jpg
    2024/
      IMG_0102.jpg
```

The HEIC and RAW files are small placeholders; the RAW is deliberately not
decodable and is the no-preview case from the glossary. The HEIC seed is
also a placeholder: sharp's prebuilt libvips can decode HEIC but has no
HEIC encoder, so a valid sample can't be generated here. That's acceptable
because the UI treats a thumbnail error as a no-preview card, so the HEIC
file still exercises the format-routing path end-to-end.

Run the end-to-end smoke test (starts compose, waits for readiness, checks
PROPFIND Depth: 1, asserts a `MOVE` with `Overwrite: F` onto an existing
filename fails with `412`, asserts a free-filename `MOVE` succeeds, then
always tears down with `docker compose down -v`):

```sh
./scripts/dev-webdav-smoke.sh
```

It is idempotent and leaves the seed folder untouched.
