// Sortie machine (issue #3, terms: see ../GLOSSARY.md and the exploration
// notes' "Sortie state shape" section). Pure derivation only — no I/O, no
// persistence. The Asset list arrives oldest-first (prepareSortie, issue
// #1/#19); Decisions arrive keyed by Asset path. Nothing about a Video
// makes it second-class here. Nothing in this module mutates its
// arguments.

/**
 * The Asset on screen: the first in oldest-first order with no Decision.
 * Already-decided Assets are never re-shown — except via Back.
 * @returns {Object|null} The Asset entry, or null when every Asset is
 *   decided (or there are none).
 */
export function currentAsset(assets, decisions) {
  return assets.find((asset) => !decisions[asset.path]) ?? null;
}

/**
 * The Asset Back would reopen: the decided Asset closest before the
 * current one. All Assets before the current one are decided, so this is
 * simply the previous Asset in queue order. Null at the first Asset —
 * Back is disabled there (Q25).
 */
export function previousDecidedAsset(assets, decisions) {
  const currentIndex = assets.findIndex((asset) => !decisions[asset.path]);
  const limit = currentIndex === -1 ? assets.length : currentIndex;
  for (let i = limit - 1; i >= 0; i -= 1) {
    if (decisions[assets[i].path]) return assets[i];
  }
  return null;
}

/**
 * Decisions after Back: the previous Asset's Decision is revoked — a
 * Skip included — so that Asset becomes current again. Returns the input
 * object unchanged when there is nothing to revoke.
 */
export function revokePreviousDecision(assets, decisions) {
  const previous = previousDecidedAsset(assets, decisions);
  if (!previous) return decisions;
  const next = { ...decisions };
  delete next[previous.path];
  return next;
}

/**
 * True when every Asset carries a Decision — an implicit Done (the user
 * need not press Done on the last Asset). An empty Source Folder is not
 * auto-Done; the user ends it explicitly.
 */
export function allDecided(assets, decisions) {
  return assets.length > 0 && assets.every((asset) => decisions[asset.path]);
}
