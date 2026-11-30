// Thumbnail loading (issue #3, terms: see ../GLOSSARY.md).
//
// An <img src="/thumb?..."> cannot carry the Authorization header, and the
// proxy forwards that header to the origin (private servers would 401), so
// thumbnails are fetched as blobs with credentials and rendered via
// object URLs. The caller owns the returned URL and must release it with
// URL.revokeObjectURL.
//
// Every failure mode answers null — meaning "no preview", never a thrown
// error: formats without a Thumbnail (RAW, see lib/assets.js), any
// non-200 response, network errors, and object-URL creation failures.

import { supportsThumbnail } from "./assets.js";

/**
 * Create a thumbnail loader bound to one server's credentials.
 *
 * @param {Object} options
 * @param {string} options.serverUrl  WebDAV base URL, forwarded as `base`.
 * @param {string} [options.username]
 * @param {string} [options.password]
 * @param {typeof fetch} [options.fetchImpl] Injectable for tests.
 * @param {string} [options.thumbPath="/thumb"] Proxy mount point.
 * @returns {(photo: {path: string, etag?: string}) => Promise<string|null>}
 *   Resolves with an object URL for the thumbnail, or null when this photo
 *   gets no preview. Never rejects.
 */
export function createThumbnailLoader({
  serverUrl,
  username,
  password,
  fetchImpl = (...args) => fetch(...args),
  thumbPath = "/thumb",
}) {
  const authorization = `Basic ${encodeBasicAuth(username, password)}`;

  return async function loadThumbnail(photo) {
    if (!supportsThumbnail(photo)) return null;

    const params = new URLSearchParams({ base: serverUrl, photoPath: photo.path });
    if (photo.etag) params.set("etag", photo.etag);

    let response;
    try {
      response = await fetchImpl(`${thumbPath}?${params}`, {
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
