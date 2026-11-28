// Theme mechanism (spec #10): the active theme is driven by a
// `data-theme` attribute on the document root. The 16 semantic color
// slots are defined once as CSS custom properties in index.css; a theme
// is just a `[data-theme="…"]` selector overriding those 16 vars.
//
// Ticket #14 ships three themes (phosphor-green dark default, amber
// dark, paper light) with a Connect-screen selector; the choice
// persists through the storage seam and is re-applied on launch.

import { readJson, writeJson } from "./storage.js";

/** localStorage key for the chosen theme (storage seam, see storage.js). */
export const THEME_KEY = "webdav-sorter:theme:v1";

/** The default theme: phosphor-green dark. */
export const DEFAULT_THEME = "phosphor-green";

/** The three shipped themes, in selector order. */
export const THEMES = [
  { name: "phosphor-green", label: "Phosphor Green (dark)" },
  { name: "amber-dark", label: "Amber (dark)" },
  { name: "paper-light", label: "Paper (light)" },
];

/**
 * Activate a theme by setting `data-theme` on the document root.
 *
 * @param {string} [name] Theme name; defaults to DEFAULT_THEME.
 */
export function applyTheme(name = DEFAULT_THEME) {
  document.documentElement.setAttribute("data-theme", name);
}

/**
 * The persisted theme choice, or DEFAULT_THEME when nothing valid is
 * stored (absent key, corrupt JSON, or an unknown theme name).
 */
export function getStoredTheme() {
  const stored = readJson(THEME_KEY);
  return THEMES.some((theme) => theme.name === stored) ? stored : DEFAULT_THEME;
}

/**
 * Choose a theme: apply it immediately and persist the choice so the
 * next launch starts on it.
 *
 * @param {string} name One of the THEMES names.
 */
export function setTheme(name) {
  applyTheme(name);
  writeJson(THEME_KEY, name);
}
