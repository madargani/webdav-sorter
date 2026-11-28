---
status: accepted
---

# Backend proxy for WebDAV instead of browser-direct + per-server CORS

The tool must work against **any** WebDAV server the user points it at,
without requiring configuration of that server. A pure-frontend client is
therefore disqualified: browsers block `PROPFIND`/`MOVE` cross-origin unless
the server sends permissive CORS headers, and the preflight `OPTIONS` must
succeed without authentication. Common servers make this impossible or
unsupported: Nextcloud deliberately sends no CORS on `/remote.php/dav`,
Synology DSM's only workaround is an SSH edit that DSM reverts on updates,
and hosted WebDAV (Box) never offered it. Apache (~10 lines) and nginx
(~40 lines, known pitfalls) are configurable, but "configure your server
first" defeats the tool's purpose.

We decided: a thin backend proxy (Node.js) forwards WebDAV requests to
the target server and generates **Thumbnails** server-side (via sharp /
libvips — the strongest HEIC story available). The browser never talks to
the WebDAV server directly.

## Considered options

- **Browser-direct + per-server CORS config**: viable only on servers the
  user administers; rejected to keep "point it at any server and go".
- **Desktop wrapper (Electron)**: no CORS problem, but a heavy distribution
  model for what is otherwise a web app.
