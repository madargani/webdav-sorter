// Metadata loading and formatting (issue #20, terms: see ../GLOSSARY.md).
//
// The Metadata Panel's facts travel exactly like a Thumbnail: an
// <img src>-style URL cannot carry the Authorization header, so the
// panel's loader fetches /meta with credentials itself. The loader's
// contract mirrors lib/thumbnails.js — never throw; every failure
// answers null, meaning "no recorded facts; the panel shows only what
// it already has" (the file date from the listing, at minimum).
//
// The pure helpers below carry the spec's policies: the date source is
// labeled, coordinates are formatted decimal degrees with a map link
// constructed client-side (no reverse geocoding, no map tiles, no
// location data leaving the deployment), and junk fields are absent
// rather than rendered.

/**
 * Create a metadata loader bound to one server's credentials.
 *
 * @param {Object} options
 * @param {string} options.serverUrl  WebDAV base URL, forwarded as `base`.
 * @param {string} [options.username]
 * @param {string} [options.password]
 * @param {typeof fetch} [options.fetchImpl] Injectable for tests.
 * @param {string} [options.metaPath="/meta"] Proxy mount point.
 * @returns {(asset: {path: string, etag?: string}) => Promise<Object|null>}
 *   Resolves with the parsed metadata object, or null when this Asset's
 *   facts are unavailable. Never rejects.
 */
export function createMetadataLoader({
  serverUrl,
  username,
  password,
  fetchImpl = (...args) => fetch(...args),
  metaPath = "/meta",
}) {
  const authorization = `Basic ${encodeBasicAuth(username, password)}`;

  return async function loadMetadata(asset) {
    // Every Asset has metadata — RAW Photos included (the route parses
    // best-effort; a RAW without facts still gets the fallback date).
    const params = new URLSearchParams({ base: serverUrl, assetPath: asset.path });
    if (asset.etag) params.set("etag", asset.etag);

    let response;
    try {
      response = await fetchImpl(`${metaPath}?${params}`, {
        headers: { Authorization: authorization },
      });
    } catch {
      return null;
    }
    if (!response?.ok) return null;

    try {
      const meta = await response.json();
      return meta && typeof meta === "object" ? meta : null;
    } catch {
      return null;
    }
  };
}

/**
 * The date this Asset was taken, with its source labeled (spec: date
 * policy). The recorded capture date wins; without one the file's
 * modification time stands in — labeled honestly, because copying a
 * file rewrites it. Null when neither source has a usable date.
 *
 * @param {Object|null} meta  Loaded metadata (dateTaken when recorded).
 * @param {Object} asset      The listing entry (lastModified fallback).
 * @returns {{iso: string, source: "recorded"|"file"}|null}
 */
export function resolveDateTaken(meta, asset) {
  const recorded = Date.parse(meta?.dateTaken ?? "");
  if (!Number.isNaN(recorded)) return { iso: meta.dateTaken, source: "recorded" };

  const fileDate = Date.parse(asset?.lastModified ?? "");
  if (Number.isNaN(fileDate)) return null;
  return { iso: new Date(fileDate).toISOString(), source: "file" };
}

/**
 * GPS coordinates as decimal degrees ("48.50500, 2.21000"), or null.
 *
 * @param {{latitude: number, longitude: number}|null|undefined} gps
 * @returns {string|null}
 */
export function formatCoordinates(gps) {
  if (!gps) return null;
  const { latitude, longitude } = gps;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
}

/**
 * Seconds as h:mm:ss (or m:ss under an hour), or null.
 *
 * @param {number|null|undefined} durationSeconds
 * @returns {string|null}
 */
export function formatDuration(durationSeconds) {
  if (typeof durationSeconds !== "number" || !Number.isFinite(durationSeconds) || durationSeconds < 0) {
    return null;
  }
  // Floor, not round: a 12.5-second clip has not reached 0:13 yet.
  const total = Math.floor(durationSeconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${minutes}:${ss}`;
}

/**
 * A link that opens the coordinates in an external map — constructed
 * client-side, so no location data leaves the deployment on the tool's
 * initiative; the user clicks it, or doesn't (spec: privacy boundary).
 *
 * @param {{latitude: number, longitude: number}|null|undefined} gps
 * @returns {string|null}
 */
export function mapLinkFor(gps) {
  if (!gps) return null;
  const { latitude, longitude } = gps;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const lat = String(latitude);
  const lon = String(longitude);
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`;
}

// Mirrors the private helper in lib/webdav.js (kept there); duplicated
// here because the WebDAV client deliberately never exposes credentials.
function encodeBasicAuth(username = "", password = "") {
  const utf8 = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (const byte of utf8) binary += String.fromCharCode(byte);
  return btoa(binary);
}
