// Poster Frame loading (issue #19, terms: see ../GLOSSARY.md).
//
// A Video's Poster Frame travels exactly like a Thumbnail
// (lib/thumbnails.js): an <img src="/poster?..."> cannot carry the
// Authorization header, and the proxy forwards that header to the origin
// (private servers would 401), so Poster Frames are fetched as blobs with
// credentials and rendered via object URLs. The caller owns the returned
// URL and must release it with URL.revokeObjectURL.
//
// Every failure mode answers null — meaning "no preview", never a thrown
// error: formats without a Poster Frame (Photos, see lib/assets.js), any
// non-200 response, network errors, and object-URL creation failures. A
// Video without a Poster Frame is still fully sortable.

import { supportsPosterFrame } from "./assets.js";

/**
 * Create a Poster Frame loader bound to one server's credentials.
 *
 * @param {Object} options
 * @param {string} options.serverUrl  WebDAV base URL, forwarded as `base`.
 * @param {string} [options.username]
 * @param {string} [options.password]
 * @param {typeof fetch} [options.fetchImpl] Injectable for tests.
 * @param {string} [options.posterPath="/poster"] Proxy mount point.
 * @returns {(asset: {path: string, etag?: string}) => Promise<string|null>}
 *   Resolves with an object URL for the Poster Frame, or null when this
 *   Video gets no preview. Never rejects.
 */
export function createPosterFrameLoader({
  serverUrl,
  username,
  password,
  fetchImpl = (...args) => fetch(...args),
  posterPath = "/poster",
}) {
  const authorization = `Basic ${encodeBasicAuth(username, password)}`;

  return async function loadPosterFrame(asset) {
    if (!supportsPosterFrame(asset)) return null;

    const params = new URLSearchParams({ base: serverUrl, assetPath: asset.path });
    if (asset.etag) params.set("etag", asset.etag);

    let response;
    try {
      response = await fetchImpl(`${posterPath}?${params}`, {
        headers: { Authorization: authorization },
      });
    } catch {
      return null;
    }
    if (!response?.ok) return null;

    try {
      return URL.createObjectURL(await response.blob());
    } catch {
      return null;
    }
  };
}

// Mirrors the private helper in lib/webdav.js (kept there); duplicated
// here because the WebDAV client deliberately never exposes credentials.
function encodeBasicAuth(username = "", password = "") {
  const utf8 = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (const byte of utf8) binary += String.fromCharCode(byte);
  return btoa(binary);
}
