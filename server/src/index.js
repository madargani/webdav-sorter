// WebDAV Sorter — backend proxy entry point (ADR 0001).
//
// Wiring only: environment → createProxy (src/proxy.js) → listen. All
// route behavior lives in proxy.js so the edge tests can drive the real
// handler on an ephemeral port (test/proxy.test.js).
//
// Env: PORT, THUMB_DIR (Thumbnail + Poster Frame cache), THUMB_MAX_BYTES,
// STATIC_DIR (built SPA, Docker only).

import path from "node:path";
import { createProxy } from "./proxy.js";

const PORT = Number(process.env.PORT ?? 3001);
const THUMB_DIR = process.env.THUMB_DIR ?? ".cache/thumbs";
const THUMB_MAX_BYTES = Number(process.env.THUMB_MAX_BYTES ?? 500 * 1024 * 1024);
// Built SPA (web/dist) — present in the Docker image, absent in dev.
const STATIC_DIR = process.env.STATIC_DIR ?? path.resolve(import.meta.dirname, "../../web/dist");

const server = createProxy({ thumbDir: THUMB_DIR, thumbMaxBytes: THUMB_MAX_BYTES, staticDir: STATIC_DIR });

// TODO (build plan): Batch execution stays in the browser via the /dav
// passthrough — concurrency 3, one retry per file (Q26).

server.listen(PORT, "0.0.0.0", () => {
  console.log(`webdav-sorter proxy listening on :${PORT}`);
});
