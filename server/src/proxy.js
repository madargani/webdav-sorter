// WebDAV Sorter — backend proxy handler (ADR 0001).
//
// The browser never talks to the WebDAV server directly; every request is
// forwarded statelessly. The browser supplies the target server base URL
// (`x-webdav-base`) and credentials (`Authorization`) per request; this
// service stores nothing (Q23).
//
// Plain node:http — Fastify/Express reject non-standard WebDAV verbs
// (PROPFIND, MOVE), so there's nothing to gain from a framework here.
//
// Domain terms (see ../GLOSSARY.md): Sortie, Asset, Move, Conflict,
// Thumbnail, Poster Frame.
//
// createProxy is the testable seam: the Poster Frame extractor and every
// outbound fetch are injectable, so the edge tests (test/proxy.test.js)
// run against a stub upstream with no real ffmpeg.

import http from "node:http";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { mkdirSync, existsSync, createWriteStream } from "node:fs";
import { readFile, writeFile, unlink } from "node:fs/promises";
import sharp from "sharp";
import { evictThumbCache } from "./thumb-cache.js";
import { createStaticHandler } from "./static.js";
import { createFfmpegPosterExtractor } from "./poster-extractor.js";
import { createSharpPhotoMetaParser, createFfprobeVideoMetaParser } from "./meta-parsers.js";

const THUMB_SIZE = 512;
// Photo formats handled by sharp (Q18). RAW files are sortable but render
// as no-preview cards.
const THUMB_FORMATS = new Set([
  ".jpg", ".jpeg", ".png", ".webp", ".gif", ".tiff", ".tif", ".heic", ".heif",
]);
// Video formats that take part in a Sortie (issue #19) and can yield a
// Poster Frame. Formats ffmpeg cannot decode degrade to no-preview.
const VIDEO_FORMATS = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"]);
// RAW containers whose recorded facts the /meta route reads best-effort
// (issue #20): sharp where it can, a direct TIFF/EXIF parse where not.
const RAW_FORMATS = new Set([
  ".cr2", ".cr3", ".nef", ".arw", ".dng", ".raf", ".orf", ".rw2", ".pef",
  ".srw", ".crw", ".mrw", ".3fr", ".erf", ".kdc", ".mef", ".mos", ".nrw",
  ".rwl", ".srf", ".x3f",
]);
// Formats the /meta route serves at all (mirrors lib/assets.js's Asset
// extensions): everything else is not a sortable Asset.
const META_PHOTO_FORMATS = new Set([...THUMB_FORMATS, ...RAW_FORMATS]);

/**
 * Create the proxy's request handler. Pinned deployments (ADR 0002) set
 * `WEBDAV_BASE_URL`; the pinned value is read from the environment per
 * process (the proxy stays stateless) and enforced server-side — requests
 * targeting any other host via `x-webdav-base` or `?base=` are rejected.
 * Unset, behavior is unchanged from ADR 0001.
 *
 * Injectables (spec #19: Testing Decisions): the Poster Frame extractor
 * and every outbound fetch, so edge tests run against a stub upstream
 * with no real ffmpeg.
 *
 * @param {object} [env] Environment to read WEBDAV_BASE_URL from.
 * @param {object} [options]
 * @param {string} [options.thumbDir] Thumbnail/Poster Frame cache dir.
 * @param {number} [options.thumbMaxBytes] Cache size cap for eviction.
 * @param {string} [options.staticDir] Built SPA dir (Docker; absent in dev).
 * @param {(options: {filePath: string}) => Promise<Buffer|null>|null}
 *   [options.extractPoster] Poster Frame extraction seam. Default: real
 *   ffmpeg/ffprobe; tests inject a fake (no binaries in CI).
 * @param {(options: {buffer: Buffer}) => Promise<object|null>}
 *   [options.parsePhotoMeta] Photo metadata seam (issue #20). Default:
 *   sharp best-effort incl. RAWs; tests inject a fake.
 * @param {(options: {filePath: string}) => Promise<object|null>}
 *   [options.parseVideoMeta] Video metadata seam (issue #20). Default:
 *   ffprobe; tests inject a fake.
 * @param {typeof fetch} [options.fetchImpl] Outbound fetch, injectable.
 * @returns {(req: import("node:http").IncomingMessage,
 *   res: import("node:http").ServerResponse) => Promise<void>}
 */
export function createProxyHandler(
  env = process.env,
  {
    thumbDir = process.env.THUMB_DIR ?? ".cache/thumbs",
    thumbMaxBytes = Number(process.env.THUMB_MAX_BYTES ?? 500 * 1024 * 1024),
    staticDir = path.resolve(import.meta.dirname, "../../web/dist"),
    extractPoster = createFfmpegPosterExtractor(),
    parsePhotoMeta = createSharpPhotoMetaParser(),
    parseVideoMeta = createFfprobeVideoMetaParser(),
    fetchImpl = (...args) => fetch(...args),
  } = {},
) {
  const pinnedBase = parsePinnedBase(env.WEBDAV_BASE_URL);

  mkdirSync(thumbDir, { recursive: true });
  const staticHandler = createStaticHandler(staticDir);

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
    // HTTP Range passthrough (issue #19): a <video> element seeks by
    // asking the proxy for partial content, which must reach the origin.
    if (req.headers.range != null) h.range = req.headers.range;
    return h;
  }

  /** A temp staging file for a full downloaded clip (ffmpeg/ffprobe need
   * a seekable file). Always in the OS temp dir — never in the
   * size-capped Thumbnail cache, where a whole clip would transiently
   * blow THUMB_MAX_BYTES and evict real cached entries (matching the
   * extractor's own temp choice, poster-extractor.js). */
  function tempClipPath(prefix) {
    return path.join(os.tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}.input`);
  }

  /**
   * One cached Asset route: /thumb, /poster and /meta share the shape —
   * format whitelist → sha1(base|path|etag) cache key → cached read →
   * origin fetch → 502 → produce → cache write → evict. Behavior is
   * identical across the three; only the extension whitelist, content
   * type, and producer differ.
   *
   * `formatMessage(ext)` answers the 415 body when the Asset's
   * extension is not served at all, null otherwise. `produce` answers a
   * Buffer to serve and cache, or an error response `{status, message}`
   * (a thrown error propagates to the handler's catch, as before).
   */
  async function serveCachedAsset({ req, res, base, assetPath, etag, cacheExt, contentType, formatMessage, produce }) {
    const ext = path.extname(assetPath).toLowerCase();
    const badFormat = formatMessage(ext);
    if (badFormat) return send(res, 415, badFormat);

    const cachePath = path.join(
      thumbDir,
      createHash("sha1").update(`${base}|${assetPath}|${etag ?? "none"}`).digest("hex") + cacheExt,
    );
    if (existsSync(cachePath)) {
      const cached = await readFile(cachePath);
      res.writeHead(200, { "content-type": contentType, "content-length": cached.length });
      return res.end(cached);
    }

    const origin = resolveAgainstBase(base, assetPath);
    const upstream = await fetchImpl(origin, {
      headers: { authorization: req.headers.authorization ?? "" },
    });
    if (!upstream.ok) return send(res, 502, `origin returned ${upstream.status}\n`);

    const body = await produce({ upstream, ext });
    if (!Buffer.isBuffer(body)) return send(res, body.status, body.message);

    await writeFile(cachePath, body);
    // Best-effort: a cache-GC failure must not fail the Asset's response.
    await evictThumbCache({ dir: thumbDir, maxBytes: thumbMaxBytes }).catch((err) =>
      console.error("thumb cache eviction failed:", err),
    );
    res.writeHead(200, { "content-type": contentType, "content-length": body.length });
    return res.end(body);
  }

  return async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");

      // No CORS handling: the browser is same-origin with this proxy (the
      // vite dev server proxies /dav, /thumb, /poster and /playback;
      // ADR 0001), so every request arrives same-origin and preflight
      // never happens.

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
        const upstream = await fetchImpl(origin, {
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

        return serveCachedAsset({
          req,
          res,
          base,
          assetPath: photoPath,
          etag,
          cacheExt: ".webp",
          contentType: "image/webp",
          formatMessage: (ext) => (THUMB_FORMATS.has(ext) ? null : "no thumbnail for this format\n"),
          produce: async ({ upstream }) =>
            sharp(Buffer.from(await upstream.arrayBuffer()))
              .rotate() // respect EXIF orientation
              .resize(THUMB_SIZE, THUMB_SIZE, { fit: "inside", withoutEnlargement: true })
              .webp({ quality: 80 })
              .toBuffer(),
        });
      }

      // --- Poster Frames (issue #19): same cache machinery as Thumbnails;
      // a Video that yields no frame degrades to no-preview, never an
      // error (the client maps any non-200 to "no preview"). ---
      if (url.pathname === "/poster" && req.method === "GET") {
        const base = url.searchParams.get("base");
        const assetPath = url.searchParams.get("assetPath");
        const etag = url.searchParams.get("etag");
        if (!base || !assetPath) return send(res, 400, "base and assetPath required\n");
        if (!baseMatchesPin(base)) return send(res, 403, pinRejectedMessage(base));

        return serveCachedAsset({
          req,
          res,
          base,
          assetPath,
          etag,
          cacheExt: ".jpg",
          contentType: "image/jpeg",
          formatMessage: (ext) => (VIDEO_FORMATS.has(ext) ? null : "no poster frame for this format\n"),
          // ffmpeg needs a seekable file, so the clip lands in a temp
          // file first; the extractor samples a frame partway into the clip.
          produce: async ({ upstream }) => {
            const tempFile = tempClipPath("extract");
            try {
              await pipeline(Readable.fromWeb(upstream.body), createWriteStream(tempFile));
            } catch (err) {
              await unlinkQuiet(tempFile);
              return { status: 502, message: `could not fetch the clip: ${err.message ?? err}\n` };
            }

            let poster = null;
            try {
              poster = await extractPoster({ filePath: tempFile });
            } catch (err) {
              console.error("poster frame extraction failed:", err);
            }
            await unlinkQuiet(tempFile);
            if (!poster) return { status: 502, message: "no poster frame for this clip\n" };
            return poster;
          },
        });
      }

      // --- Metadata (issue #20): the recorded facts about an Asset, on
      // demand. Mirrors /thumb: the full file is downloaded once and
      // parsed, the parsed result cached under the same etag-keyed,
      // evicting disk-cache pattern. Parsers are injectable (spec:
      // Testing Decisions); a parse that yields nothing is a non-200,
      // and the panel degrades to absent fields either way. ---
      if (url.pathname === "/meta" && req.method === "GET") {
        const base = url.searchParams.get("base");
        const assetPath = url.searchParams.get("assetPath");
        const etag = url.searchParams.get("etag");
        if (!base || !assetPath) return send(res, 400, "base and assetPath required\n");
        if (!baseMatchesPin(base)) return send(res, 403, pinRejectedMessage(base));

        return serveCachedAsset({
          req,
          res,
          base,
          assetPath,
          etag,
          cacheExt: ".json",
          contentType: "application/json",
          formatMessage: (ext) =>
            VIDEO_FORMATS.has(ext) || META_PHOTO_FORMATS.has(ext)
              ? null
              : "no metadata for this format\n",
          produce: async ({ upstream, ext }) => {
            let meta = null;
            if (VIDEO_FORMATS.has(ext)) {
              // ffprobe needs a seekable file, like the Poster Frame
              // extractor.
              const tempFile = tempClipPath("meta");
              try {
                await pipeline(Readable.fromWeb(upstream.body), createWriteStream(tempFile));
              } catch (err) {
                await unlinkQuiet(tempFile);
                return { status: 502, message: `could not fetch the clip: ${err.message ?? err}\n` };
              }
              try {
                meta = await parseVideoMeta({ filePath: tempFile });
              } catch (err) {
                console.error("video metadata parsing failed:", err);
              }
              await unlinkQuiet(tempFile);
            } else {
              try {
                meta = await parsePhotoMeta({ buffer: Buffer.from(await upstream.arrayBuffer()) });
              } catch (err) {
                console.error("photo metadata parsing failed:", err);
              }
            }
            if (!meta || typeof meta !== "object") {
              return { status: 502, message: "no metadata for this file\n" };
            }
            return Buffer.from(JSON.stringify({ kind: VIDEO_FORMATS.has(ext) ? "video" : "photo", ...meta }));
          },
        });
      }

      // --- Video playback (issue #19): stream through the proxy with
      // Range passthrough. A native <video> element cannot attach
      // headers, so the stateless contract travels in the query string
      // exactly like /thumb's `base`: base, assetPath, and the Basic
      // credentials, per request (ADR 0001). ---
      // WARNING: never log req.url in this handler — the query string
      // carries the credentials.
      if (url.pathname === "/playback" && req.method === "GET") {
        const base = url.searchParams.get("base");
        const assetPath = url.searchParams.get("assetPath");
        const auth = url.searchParams.get("auth") ?? "";
        if (!base || !assetPath) return send(res, 400, "base and assetPath required\n");
        if (!baseMatchesPin(base)) return send(res, 403, pinRejectedMessage(base));

        const origin = resolveAgainstBase(base, assetPath);
        const headers = { authorization: auth, "user-agent": "webdav-sorter" };
        if (req.headers.range != null) headers.range = req.headers.range;
        const upstream = await fetchImpl(origin, { headers, redirect: "manual" });

        const responseHeaders = {};
        upstream.headers.forEach((v, k) => (responseHeaders[k] = v));
        delete responseHeaders["transfer-encoding"];
        res.writeHead(upstream.status, responseHeaders);
        if (upstream.body) {
          Readable.fromWeb(upstream.body).pipe(res);
        } else res.end();
        return;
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

/**
 * Create the proxy server (not listening — index.js wires env and port).
 * @param {object} [options] Passed through to createProxyHandler.
 * @returns {import("node:http").Server}
 */
export function createProxy(options = {}) {
  const handler = createProxyHandler(options.env ?? process.env, options);
  return http.createServer((req, res) => {
    handler(req, res).catch((err) => {
      console.error(err);
      if (!res.headersSent) res.writeHead(500).end(`${err.message ?? "internal error"}\n`);
    });
  });
}

async function unlinkQuiet(file) {
  await unlink(file).catch(() => {});
}
