// Shared Basic auth encoding (terms: see ../GLOSSARY.md).
//
// One helper for every lib that builds an Authorization value (or a
// query-string credential) from the connection's {serverUrl, username,
// password} triple: playback.js, metadata.js, poster-frames.js. The
// WebDAV client (webdav.js) keeps its own private copy — it deliberately
// never exposes credentials to the other libs.

/**
 * The Base64 of "username:password", UTF-8 encoded (RFC 7617).
 *
 * @param {string} [username]
 * @param {string} [password]
 * @returns {string}
 */
export function encodeBasicAuth(username = "", password = "") {
  const utf8 = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (const byte of utf8) binary += String.fromCharCode(byte);
  return btoa(binary);
}
