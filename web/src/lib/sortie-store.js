// Sortie persistence (see ../../../GLOSSARY.md and the exploration notes'
// "Sortie state shape" / "localStorage" sections).
//
// A Sortie is stored under a key derived from the normalized server base
// URL and the Source Folder path, so the same server+folder resumes where
// it left off while other folders and servers stay isolated. Decisions are
// written synchronously as they are made (recordDecision) so a crashed tab
// is resumable. The password is NEVER persisted: only the sorting screens
// hold it, in memory.

import { readJson, writeJson, removeKey } from "./storage.js";

/** localStorage key for the remembered connection (baseUrl + username). */
export const CONNECTION_KEY = "webdav-sorter:connection:v1";

const SORTIE_PREFIX = "webdav-sorter:sortie:v1";

/** Normalize a base URL for keying: absolute, host lowercased, trailing slash. */
function normalizeBaseUrl(baseUrl) {
  const url = new URL(baseUrl);
  const path = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
  return `${url.protocol}//${url.host}${path}`;
}

/** Storage key for one server + Source Folder's Sortie. */
export function sortieKey(baseUrl, sourcePath) {
  return `${SORTIE_PREFIX}:${normalizeBaseUrl(baseUrl)}|${sourcePath}`;
}

/**
 * Create an empty Sortie for a server and Source Folder. The password is
 * deliberately not part of the record.
 */
export function createSortie({ baseUrl, username, sourceFolder }) {
  const now = new Date().toISOString();
  return {
    version: 1,
    server: { baseUrl: normalizeBaseUrl(baseUrl), username },
    sourceFolder,
    decisions: {},
    createdAt: now,
    updatedAt: now,
  };
}

/** Persist the Sortie synchronously. */
export function saveSortie(sortie) {
  writeJson(sortieKey(sortie.server.baseUrl, sortie.sourceFolder.path), sortie);
}

/** Load a stored Sortie, or null when none exists / the record is corrupt. */
export function loadSortie(baseUrl, sourcePath) {
  const sortie = readJson(sortieKey(baseUrl, sourcePath));
  return sortie && sortie.version === 1 ? sortie : null;
}

/**
 * Delete the stored Sortie. Called by the completion flow once the batch
 * has executed (later tickets); nothing else clears it.
 */
export function clearSortie(baseUrl, sourcePath) {
  removeKey(sortieKey(baseUrl, sourcePath));
}

/**
 * Record one Decision (a Move destination or a Skip) for an Asset path,
 * persisting it synchronously. Returns the updated Sortie.
 */
export function recordDecision(sortie, path, decision) {
  const now = new Date().toISOString();
  const updated = {
    ...sortie,
    decisions: { ...sortie.decisions, [path]: { ...decision, decidedAt: now } },
    updatedAt: now,
  };
  saveSortie(updated);
  return updated;
}

/**
 * Remove one Asset's Decision (Back on the Sort screen), persisting the
 * change synchronously like recordDecision. Returns the updated Sortie.
 */
export function revokeDecision(sortie, path) {
  const decisions = { ...sortie.decisions };
  delete decisions[path];
  const updated = { ...sortie, decisions, updatedAt: new Date().toISOString() };
  saveSortie(updated);
  return updated;
}

/**
 * Drop stored Decisions whose files are no longer in the Source Folder.
 * Decisions for still-present paths are kept even if their content
 * changed; the caller decides what to do about the dropped ones.
 *
 * @returns {{ decisions: Object, droppedCount: number }}
 */
export function reconcileDecisions(storedDecisions, listedPaths) {
  const present = new Set(listedPaths);
  const decisions = {};
  let droppedCount = 0;
  for (const [path, decision] of Object.entries(storedDecisions ?? {})) {
    if (present.has(path)) decisions[path] = decision;
    else droppedCount += 1;
  }
  return { decisions, droppedCount };
}
