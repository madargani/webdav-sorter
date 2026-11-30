// WebDAV Sorter — backend proxy entry point (ADR 0001, ADR 0002).
//
// Wiring only: environment → createProxy (src/proxy.js) → listen. All
// route behavior lives in proxy.js so the edge tests can drive the real
// handler on an ephemeral port (test/proxy.test.js, test/pin.test.js).
//
// Env: PORT, THUMB_DIR (Thumbnail + Poster Frame cache), THUMB_MAX_BYTES,
// STATIC_DIR (built SPA, Docker only), WEBDAV_BASE_URL (pin, ADR 0002).

import path from "node:path";
import { pathToFileURL } from "node:url";
import { createProxy } from "./proxy.js";

// Re-exported for the pin tests (ticket #21): they drive the handler
// directly on an ephemeral port with an injected env.
export { createProxyHandler } from "./proxy.js";

const PORT = Number(process.env.PORT ?? 3001);
const THUMB_DIR = process.env.THUMB_DIR ?? ".cache/thumbs";
const THUMB_MAX_BYTES = Number(process.env.THUMB_MAX_BYTES ?? 500 * 1024 * 1024);
// Built SPA (web/dist) — present in the Docker image, absent in dev.
const STATIC_DIR = process.env.STATIC_DIR ?? path.resolve(import.meta.dirname, "../../web/dist");

const server = createProxy({ thumbDir: THUMB_DIR, thumbMaxBytes: THUMB_MAX_BYTES, staticDir: STATIC_DIR });

// TODO (build plan): Batch execution stays in the browser via the /dav
// passthrough — concurrency 3, one retry per file (Q26).

// Only listen when run as the entry point, so tests can import the
// handler factory without binding a port.
const isEntryPoint = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntryPoint) {
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`webdav-sorter proxy listening on :${PORT}`);
  });
}
