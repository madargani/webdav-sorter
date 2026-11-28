// Sortie machine (issue #3, terms: see ../GLOSSARY.md and the exploration
// notes' "Sortie state shape" section). Pure derivation only — no I/O, no
// persistence. The photo list arrives oldest-first (prepareSortie, issue
// #1); Decisions arrive keyed by photo path. Nothing here mutates its
// arguments.

/**
 * The photo on screen: the first in oldest-first order with no Decision.
 * Already-decided photos are never re-shown — except via Back.
 * @returns {Object|null} The photo entry, or null when every photo is
 *   decided (or there are none).
 */
export function currentPhoto(photos, decisions) {
  return photos.find((photo) => !decisions[photo.path]) ?? null;
}

/**
 * The photo Back would reopen: the decided photo closest before the
 * current one. All photos before the current one are decided, so this is
 * simply the previous photo in queue order. Null at the first photo —
 * Back is disabled there (Q25).
 */
export function previousDecidedPhoto(photos, decisions) {
  const currentIndex = photos.findIndex((photo) => !decisions[photo.path]);
  const limit = currentIndex === -1 ? photos.length : currentIndex;
  for (let i = limit - 1; i >= 0; i -= 1) {
    if (decisions[photos[i].path]) return photos[i];
  }
  return null;
}

/**
 * Decisions after Back: the previous photo's Decision is revoked — a
 * Skip included — so that photo becomes current again. Returns the input
 * object unchanged when there is nothing to revoke.
 */
export function revokePreviousDecision(photos, decisions) {
  const previous = previousDecidedPhoto(photos, decisions);
  if (!previous) return decisions;
  const next = { ...decisions };
  delete next[previous.path];
  return next;
}

/**
 * True when every photo carries a Decision — an implicit Done (the user
 * need not press Done on the last photo). An empty Source Folder is not
 * auto-Done; the user ends it explicitly.
 */
export function allDecided(photos, decisions) {
  return photos.length > 0 && photos.every((photo) => decisions[photo.path]);
}
