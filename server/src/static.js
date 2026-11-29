// Static file serving for the built SPA (web/dist), so a single container
// can serve the app and the /dav + /thumb proxy on one port (deploy plan).
// In dev the dist dir is absent and the handler declines every request —
// vite serves the SPA and proxies the API paths instead.

import path from "node:path";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

const CONTENT_TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

/**
 * Returns an async handler (req, res, pathname) => boolean that serves
 * GET/HEAD requests for files under `distDir`; `true` means handled.
 */
export function createStaticHandler(distDir) {
  const available = existsSync(distDir);
  return async (req, res, pathname) => {
    if (!available || !["GET", "HEAD"].includes(req.method)) return false;

    // Decode first: %2e%2e must not escape the dist dir. Malformed
    // sequences (e.g. /%zz) decline rather than throw.
    let rel;
    try {
      rel = decodeURIComponent(pathname).replace(/^\/+/, "");
    } catch {
      return false;
    }
    const file = path.resolve(distDir, rel);
    if (path.relative(distDir, file).startsWith("..")) return false;

    const served = rel === "" ? path.join(distDir, "index.html") : file;
    let body;
    try {
      body = await readFile(served);
    } catch {
      return false; // missing file or a directory — caller 404s
    }

    const type = CONTENT_TYPES[path.extname(served)] ?? "application/octet-stream";
    res.writeHead(200, { "content-type": type, "content-length": body.length });
    res.end(req.method === "HEAD" ? undefined : body);
    return true;
  };
}
