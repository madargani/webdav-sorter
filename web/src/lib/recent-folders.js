// Recent Folders (issue #4, terms: see ../../GLOSSARY.md).
//
// The three Destination Folders most recently targeted by a *confirmed
// Batch*, most-recent first, persisted in localStorage per server.
// They are refreshed ONLY by executed Batches — choosing a folder in
// the DirectoryPicker never writes here (that is the caller's contract,
// not this module's).
//
// Within one batch the completion order of Moves is nondeterministic
// (3 in parallel), so recency falls back to queue order: the *last*
// destination in the queue is the most recent use. Processing the
// queue in order and promoting each use to slot 1 yields that ranking
// and de-duplicates by path for free.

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
 * Refresh Recent Folders after an executed Batch.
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
