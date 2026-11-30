// Pin state for the Connect screen (issue #21, ADR 0002).
//
// The server is the single source of truth: GET /config reports the
// pinned WebDAV base (WEBDAV_BASE_URL on the proxy) or null when the
// deployment is unpinned. The client never reads the environment
// itself, so pin state can't drift between proxy and UI. A failure to
// reach /config degrades to unpinned — pinning is a convenience in the
// UI; the proxy is the enforcement boundary either way.

/**
 * Load the deployment's pin state from the proxy.
 *
 * @param {Object} [options]
 * @param {typeof fetch} [options.fetchImpl] Injectable fetch for tests.
 * @returns {Promise<{webdavBaseUrl: string|null}>} The pinned WebDAV
 *   base URL, or null when unpinned (or unreachable).
 */
export async function loadServerConfig({ fetchImpl = fetch } = {}) {
  try {
    const res = await fetchImpl("/config");
    if (!res.ok) return { webdavBaseUrl: null };
    const config = await res.json();
    return { webdavBaseUrl: config.webdavBaseUrl ?? null };
  } catch {
    return { webdavBaseUrl: null };
  }
}
