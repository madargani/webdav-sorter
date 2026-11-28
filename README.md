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
