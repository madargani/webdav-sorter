// Recent Folders (terms: see ../../GLOSSARY.md).
//
// The three Destination Folders most recently *chosen* as a destination
// during sorting, most-recent first, persisted in localStorage per
// server. Every choice refreshes them — via the quick-choose or the
// DirectoryPicker, in App's handleDecide; a re-decision that later
// changes still leaves each earlier choice promoted. The executed
// Batch never writes here.
//
// A single call records one or more destinations in queue order.

const KEY_PREFIX = "webdav-sorter:recent:v1:";
const MAX_RECENT = 3;

/**
 * Read the stored Recent Folders for a server.
 * @param {string} baseUrl WebDAV server base URL; trailing slash optional.
 * @returns {Array<{path: string, name: string, usedAt: string}>} Most-recent first; empty when none (never throws).
 */
export function getRecentFolders(baseUrl) {
  const raw = localStorage.getItem(storageKey(baseUrl));
  if (!raw) return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (entry) =>
      entry &&
      typeof entry.path === "string" &&
      typeof entry.name === "string" &&
      typeof entry.usedAt === "string",
  );
}

/**
 * Refresh Recent Folders with chosen destinations, in choice order.
 *
 * @param {string} baseUrl WebDAV server base URL; trailing slash optional.
 * @param {Array<{path: string, name: string}>} destinations The Destination
 *   Folders targeted by the batch, in queue order. Each use promotes its
 *   folder to slot 1 (strict recency); duplicates are ignored. Only the
 *   three most recent are kept.
 * @returns {Array<{path: string, name: string, usedAt: string}>} The stored list, most-recent first.
 */
export function recordRecentFolders(baseUrl, destinations) {
  const stored = getRecentFolders(baseUrl);
  if (!Array.isArray(destinations) || destinations.length === 0) return stored;

  const usedAt = new Date().toISOString();
  let list = stored;
  for (const destination of destinations) {
    if (!destination || typeof destination.path !== "string") continue;
    const entry = {
      path: destination.path,
      name: typeof destination.name === "string" ? destination.name : destination.path,
      usedAt,
    };
    list = [entry, ...list.filter((existing) => existing.path !== entry.path)];
  }
  list = list.slice(0, MAX_RECENT);

  try {
    localStorage.setItem(storageKey(baseUrl), JSON.stringify(list));
  } catch {
    // Quota/unavailability must never break a completed batch.
  }
  return list;
}

// "https://host/dav/" and "https://host/dav" are the same server.
function storageKey(baseUrl) {
  return `${KEY_PREFIX}${String(baseUrl).trim().replace(/\/+$/, "")}`;
}
