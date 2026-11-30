// WebDAV Sorter — backend proxy (ADR 0001).
//
// The browser never talks to the WebDAV server directly; every request is
// forwarded statelessly. The browser supplies the target server base URL
// (`x-webdav-base`) and credentials (`Authorization`) per request; this
// service stores nothing (Q23).
//
// Plain node:http — Fastify/Express reject non-standard WebDAV verbs
// (PROPFIND, MOVE), so there's nothing to gain from a framework here.
//
// Domain terms (see ../GLOSSARY.md): Sortie, Move, Conflict, Thumbnail.

import http from "node:http";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { mkdirSync, existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { evictThumbCache } from "./thumb-cache.js";
import { createStaticHandler } from "./static.js";

const PORT = Number(process.env.PORT ?? 3001);
const THUMB_DIR = process.env.THUMB_DIR ?? ".cache/thumbs";
const THUMB_MAX_BYTES = Number(process.env.THUMB_MAX_BYTES ?? 500 * 1024 * 1024);
// Built SPA (web/dist) — present in the Docker image, absent in dev.
const STATIC_DIR = process.env.STATIC_DIR ?? path.resolve(import.meta.dirname, "../../web/dist");
const THUMB_SIZE = 512;
// Photo formats handled by sharp (Q18). RAW files are sortable but render
// as no-preview cards; videos are out of scope for v1 (Q19).
const THUMB_FORMATS = new Set([
  ".jpg", ".jpeg", ".png", ".webp", ".gif", ".tiff", ".tif", ".heic", ".heif",
]);

mkdirSync(THUMB_DIR, { recursive: true });
const staticHandler = createStaticHandler(STATIC_DIR);

function send(res, status, body, type = "text/plain") {
  res.writeHead(status, {
    "content-type": type,
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

/** Resolve `urlPath` against the request's base URL (always a directory). */
function resolveAgainstBase(base, urlPath) {
  if (!base) throw new Error("missing x-webdav-base header");
  return new URL(urlPath, base.endsWith("/") ? base : base + "/");
}

function targetUrl(req, urlPath) {
  return resolveAgainstBase(req.headers["x-webdav-base"], urlPath);
}

function forwardHeaders(req) {
  const h = {
    authorization: req.headers.authorization,
    "user-agent": "webdav-sorter",
  };
  if (req.headers.depth != null) h.depth = req.headers.depth;
  // Overwrite: F — a Move into a Destination that already exists must
  // FAIL, leaving both files untouched (Conflict, Q7).
  h.overwrite = req.headers.overwrite ?? "F";
  if (req.headers.destination != null) h.destination = req.headers.destination;
  return h;
}

/**
 * Create the proxy's request handler. Pinned deployments (ADR 0002) set
 * `WEBDAV_BASE_URL`; the pinned value is read from the environment per
 * process (the proxy stays stateless) and enforced server-side — requests
 * targeting any other host via `x-webdav-base` or `?base=` are rejected.
 * Unset, behavior is unchanged from ADR 0001.
 *
 * Exported (with an injectable env) so tests can drive the HTTP edge.
 */
export function createProxyHandler(env = process.env) {
  const pinnedBase = parsePinnedBase(env.WEBDAV_BASE_URL);

  return async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);

    // No CORS handling: the browser is same-origin with this proxy (the
    // vite dev server proxies /dav and /thumb; ADR 0001), so every request
    // arrives same-origin and preflight never happens.

    // --- Pin state for the frontend (single source of truth, #21) ---
    if (url.pathname === "/config" && req.method === "GET") {
      return send(res, 200, JSON.stringify({ webdavBaseUrl: pinnedBase }), "application/json");
    }

    // --- WebDAV pass-through: everything under /dav/* ---
    if (url.pathname.startsWith("/dav/")) {
      if (!baseMatchesPin(req.headers["x-webdav-base"])) {
        return send(res, 403, pinRejectedMessage(req.headers["x-webdav-base"]));
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;

      const origin = targetUrl(req, url.pathname.slice("/dav".length) + url.search);
      const upstream = await fetch(origin, {
        method: req.method,
        headers: forwardHeaders(req),
        body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
        redirect: "manual",
      });

      const headers = {};
      upstream.headers.forEach((v, k) => (headers[k] = v));
      delete headers["transfer-encoding"];
      res.writeHead(upstream.status, headers);
      if (upstream.body) {
        // Buffer pass-through is fine: PROPFIND bodies are small and MOVE
        // returns no body. Original-file GETs stream through Readable.
        const { Readable } = await import("node:stream");
        Readable.fromWeb(upstream.body).pipe(res);
      } else res.end();
      return;
    }

    // --- Thumbnails (Q24: disk cache keyed by server + path + ETag) ---
    if (url.pathname === "/thumb" && req.method === "GET") {
      const base = url.searchParams.get("base");
      const photoPath = url.searchParams.get("photoPath");
      const etag = url.searchParams.get("etag");
      if (!base || !photoPath) return send(res, 400, "base and photoPath required\n");
      if (!baseMatchesPin(base)) return send(res, 403, pinRejectedMessage(base));

      const ext = path.extname(photoPath).toLowerCase();
      if (!THUMB_FORMATS.has(ext)) return send(res, 415, "no thumbnail for this format\n");

      const cachePath = path.join(
        THUMB_DIR,
        createHash("sha1").update(`${base}|${photoPath}|${etag ?? "none"}`).digest("hex") + ".webp",
      );
      if (existsSync(cachePath)) {
        const cached = await readFile(cachePath);
        res.writeHead(200, { "content-type": "image/webp", "content-length": cached.length });
        return res.end(cached);
      }

      const origin = resolveAgainstBase(base, photoPath);
      const upstream = await fetch(origin, {
        headers: { authorization: req.headers.authorization ?? "" },
      });
      if (!upstream.ok) return send(res, 502, `origin returned ${upstream.status}\n`);

      const thumb = await sharp(Buffer.from(await upstream.arrayBuffer()))
        .rotate() // respect EXIF orientation
        .resize(THUMB_SIZE, THUMB_SIZE, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
      await writeFile(cachePath, thumb);
      // Best-effort: a cache-GC failure must not fail the thumbnail.
      await evictThumbCache({ dir: THUMB_DIR, maxBytes: THUMB_MAX_BYTES }).catch((err) =>
        console.error("thumb cache eviction failed:", err),
      );
      res.writeHead(200, { "content-type": "image/webp", "content-length": thumb.length });
      return res.end(thumb);
    }

    // --- Built SPA (production/Docker: the proxy serves web/dist) ---
    if (await staticHandler(req, res, url.pathname)) return;

    return send(res, 404, "not found\n");
  } catch (err) {
    const status = err.message?.includes("x-webdav-base") ? 400 : 500;
    if (status === 500) console.error(err);
    return send(res, status, `${err.message ?? "internal error"}\n`);
  }
  };

  /** Pinned deployments forward to exactly one origin (ADR 0002). */
  function baseMatchesPin(base) {
    if (pinnedBase == null) return true; // unpinned: today's behavior
    if (base == null) return false;
    try {
      return normalizeBase(base) === normalizeBase(pinnedBase);
    } catch {
      return false;
    }
  }

  function pinRejectedMessage(base) {
    return `this deployment is pinned to ${pinnedBase} (WEBDAV_BASE_URL); refusing request for ${base ?? "no base"}\n`;
  }
}

/** Normalize a base for comparison: `http://h/x` ≡ `http://h/x/`. */
function normalizeBase(base) {
  const href = new URL(base).href;
  return href.endsWith("/") ? href.slice(0, -1) : href;
}

/** The pinned base, or null when WEBDAV_BASE_URL is unset/empty. */
function parsePinnedBase(value) {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    new URL(trimmed);
  } catch {
    throw new Error(`WEBDAV_BASE_URL is not a valid URL: ${trimmed}`);
  }
  return trimmed;
}

// TODO (build plan): Batch execution stays in the browser via the /dav
// passthrough — concurrency 3, one retry per file (Q26).

const server = http.createServer(createProxyHandler());

// Only listen when run as the entry point, so tests can import the
// handler factory without binding a port.
const isEntryPoint = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntryPoint) {
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`webdav-sorter proxy listening on :${PORT}`);
  });
}
