// Playback URL construction (issue #19, terms: see ../GLOSSARY.md).
//
// A native <video controls> element streams its source; it cannot attach
// an Authorization header the way the thumbnail blob fetch does, and a
// blob would mean downloading the whole clip. So playback goes through
// the proxy's stateless /playback route (ADR 0001): the base, the Asset
// path, and the Basic credentials travel per request in the query string,
// and the proxy forwards HTTP Range so seeking stays instant. The
// credentials live in memory only (Connect screen wiring) and never reach
// localStorage.

/**
 * Build the proxy playback URL for one Video Asset.
 *
 * @param {Object} connection {serverUrl, username, password}
 * @param {Object} asset      The Video entry — only `path` is used.
 * @param {Object} [options]
 * @param {string} [options.playbackPath="/playback"] Proxy mount point.
 * @returns {string} A same-origin URL for the <video> element's src.
 */
export function assetPlaybackUrl(
  { serverUrl, username = "", password = "" },
  asset,
  { playbackPath = "/playback" } = {},
) {
  const params = new URLSearchParams({
    base: serverUrl,
    assetPath: asset.path,
    auth: `Basic ${encodeBasicAuth(username, password)}`,
  });
  return `${playbackPath}?${params.toString()}`;
}

// Mirrors the private helper in lib/webdav.js (kept there); duplicated
// here because the WebDAV client deliberately never exposes credentials.
function encodeBasicAuth(username = "", password = "") {
  const utf8 = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (const byte of utf8) binary += String.fromCharCode(byte);
  return btoa(binary);
}
