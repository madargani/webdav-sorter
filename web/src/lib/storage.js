// Safe localStorage wrapper (see ../../../GLOSSARY.md and the exploration
// notes' localStorage section). All persisted state goes through here so a
// corrupt or unavailable store degrades to "nothing saved" instead of
// crashing the app.

/**
 * Read and parse a JSON value. Returns null when the key is absent, the
 * stored text is not valid JSON, or localStorage is unavailable.
 */
export function readJson(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Serialize and store a JSON value. Silently no-ops when localStorage is
 * unavailable or over quota.
 */
export function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Unavailable or full: persistence is best-effort.
  }
}

/** Delete a key; never throws. */
export function removeKey(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Unavailable: nothing to delete.
  }
}
