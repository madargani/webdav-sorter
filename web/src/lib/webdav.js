// Browser-side WebDAV client. Talks only to the backend proxy (ADR 0001):
// every request goes to `proxyPath`, carrying the target server
// (`x-webdav-base`) and credentials (`Authorization`) per request. Nothing
// is persisted — credentials live in this instance's memory only.

const DAV_NS = "DAV:";

/**
 * @typedef {Object} DavEntry
 * @property {string} name          Decoded file/folder name.
 * @property {string} path          Decoded absolute path on the WebDAV server.
 * @property {boolean} isFolder
 * @property {string|null} lastModified ISO 8601 timestamp, or null.
 * @property {string|null} etag     Server ETag including quotes, or null.
 * @property {number|null} size     Bytes for files; null for folders/unknown.
 */

/**
 * @typedef {Object} MoveResult
 * @property {boolean} ok
 * @property {boolean} conflict  True when the Destination already exists.
 * @property {number} status     HTTP status; 0 for a network failure.
 * @property {Error} [error]     Present for network failures.
 */

export class WebDAVError extends Error {
  constructor(message, { status = 0, cause } = {}) {
    super(message, { cause });
    this.name = "WebDAVError";
    this.status = status;
  }
}

/**
 * A stateless WebDAV client for the backend proxy (ADR 0001).
 *
 * Every request goes to `proxyPath` with `Authorization` and
 * `x-webdav-base` headers; credentials live only in this instance.
 * Paths are absolute paths on the target server, as returned by
 * {@link WebDAVClient#listFolder}.
 */
export class WebDAVClient {
  #serverUrl;
  #authorization;
  #proxyPath;
  #fetch;

  /**
   * @param {Object} options
   * @param {string} options.serverUrl WebDAV base URL, e.g.
   *   `https://dav.example.com/remote.php/dav/files/alice/`.
   * @param {string} [options.username]
   * @param {string} [options.password]
   * @param {string} [options.proxyPath="/dav"] Backend proxy mount point.
   * @param {typeof fetch} [options.fetchImpl] Injectable fetch for tests.
   */
  constructor({
    serverUrl,
    username,
    password,
    proxyPath = "/dav",
    fetchImpl = (...args) => fetch(...args),
  }) {
    if (!serverUrl) throw new TypeError("serverUrl is required");
    this.#serverUrl = serverUrl.endsWith("/") ? serverUrl : `${serverUrl}/`;
    this.#authorization = `Basic ${encodeBasicAuth(username, password)}`;
    this.#proxyPath = proxyPath.replace(/\/+$/, "");
    this.#fetch = fetchImpl;
  }

  /** One level of a folder's children; the folder itself is omitted.
   * @returns {Promise<DavEntry[]>}
   */
  async listFolder(path = "/") {
    const body = await this.#request(path, {
      method: "PROPFIND",
      headers: { Depth: "1", "Content-Type": "application/xml; charset=utf-8" },
      body: '<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/><D:getlastmodified/><D:getetag/><D:getcontentlength/></D:prop></D:propfind>',
    });
    return parseMultistatus(body, path);
  }

  /**
   * Move an Asset. Resolves with the outcome instead of throwing so a Batch
   * can continue past a Failure (Q8). `conflict` is true only for HTTP
   * 412 (Destination already exists); both files are untouched because
   * the request always sends `Overwrite: F` (Q7). Everything else —
   * including 409 (usually a missing intermediate collection), 423,
   * 5xx, and network errors — is a Failure.
   * @returns {Promise<MoveResult>}
   */
  async move(fromPath, toPath) {
    let outcome;
    try {
      outcome = await this.#send(fromPath, {
        method: "MOVE",
        headers: {
          Overwrite: "F",
          Destination: this.#destinationUrl(toPath),
        },
      });
    } catch (error) {
      return { ok: false, conflict: false, status: 0, error };
    }

    if (outcome.ok) return { ok: true, conflict: false, status: outcome.status };
    return {
      ok: false,
      conflict: outcome.status === 412,
      status: outcome.status,
    };
  }

  async #request(path, options) {
    const { ok, status, body } = await this.#send(path, options);
    if (!ok) {
      throw new WebDAVError(`WebDAV request failed with status ${status}`, { status });
    }
    return body;
  }

  async #send(path, { method, headers = {}, body }) {
    try {
      const response = await this.#fetch(this.#proxyUrl(path), {
        method,
        headers: {
          Authorization: this.#authorization,
          "x-webdav-base": this.#serverUrl,
          ...headers,
        },
        body,
      });
      return {
        ok: response.ok,
        status: response.status,
        body: await response.text(),
      };
    } catch (err) {
      throw new WebDAVError(`WebDAV request failed: ${err.message}`, { cause: err });
    }
  }

  #proxyUrl(path) {
    return `${this.#proxyPath}${encodePath(path)}`;
  }

  #destinationUrl(path) {
    return new URL(encodePath(path), this.#serverUrl).href;
  }
}

function encodeBasicAuth(username = "", password = "") {
  const utf8 = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  for (const byte of utf8) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Percent-encode each path segment, leaving separators intact. */
function encodePath(path) {
  const withSlash = path.startsWith("/") ? path : `/${path}`;
  return withSlash
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function parseMultistatus(xml, requestedPath) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (!doc || doc.getElementsByTagName("parsererror").length > 0) {
    throw new WebDAVError("WebDAV server returned malformed multistatus XML");
  }

  const selfPath = normalizePath(requestedPath);
  const entries = [];
  for (const response of doc.getElementsByTagNameNS(DAV_NS, "response")) {
    const href = directChild(response, "href")?.textContent?.trim();
    if (!href) continue;

    const path = hrefToPath(href);
    if (path === null || path === selfPath) continue;

    const prop = successfulProps(response);
    const resourceType = davChild(prop, "resourcetype");
    const lastModifiedRaw = davChild(prop, "getlastmodified")?.textContent?.trim();
    const lastModified = lastModifiedRaw ? new Date(lastModifiedRaw) : null;
    const etag = davChild(prop, "getetag")?.textContent?.trim();
    const sizeRaw = davChild(prop, "getcontentlength")?.textContent?.trim();
    const size = sizeRaw === undefined ? null : Number.parseInt(sizeRaw, 10);

    entries.push({
      name: path.split("/").pop() ?? "",
      path,
      isFolder: Boolean(resourceType?.getElementsByTagNameNS(DAV_NS, "collection").length),
      lastModified:
        lastModified && !Number.isNaN(lastModified.getTime()) ? lastModified.toISOString() : null,
      etag: etag || null,
      size: Number.isFinite(size) && size >= 0 ? size : null,
    });
  }
  return entries;
}

function directChild(element, localName) {
  for (const child of element.children ?? []) {
    if (child.namespaceURI === DAV_NS && child.localName === localName) return child;
  }
  return null;
}

function davChild(element, localName) {
  return element?.getElementsByTagNameNS(DAV_NS, localName)[0] ?? null;
}

// Prefer the propstat carrying a 200 status; a 404 propstat can repeat the
// same property names with no value.
function successfulProps(response) {
  const propstats = Array.from(response.children ?? []).filter(
    (child) => child.namespaceURI === DAV_NS && child.localName === "propstat"
  );
  const ok = propstats.find((propstat) =>
    directChild(propstat, "status")?.textContent?.includes(" 200 ")
  );
  const chosen = ok ?? propstats[0];
  return (chosen && directChild(chosen, "prop")) || directChild(response, "prop");
}

function hrefToPath(href) {
  let pathname;
  try {
    pathname = new URL(href, "http://webdav.invalid").pathname;
  } catch {
    return null;
  }
  return normalizePath(pathname.split("/").map(decodeSegment).join("/"));
}

function decodeSegment(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function normalizePath(path) {
  const withLeadingSlash = path.startsWith("/") ? path : `/${path}`;
  if (withLeadingSlash === "/") return "/";
  return withLeadingSlash.replace(/\/+$/, "");
}
