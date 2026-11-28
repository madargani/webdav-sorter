// Theme mechanism (spec #10): the active theme is driven by a
// `data-theme` attribute on the document root. The 16 semantic color
// slots are defined once as CSS custom properties in index.css; a theme
// is just a `data-theme="…"` selector overriding those 16 vars.
//
// The phosphor-green dark theme is the default (ticket #11); further
// themes and the Connect-screen selector arrive in later tickets.

/** The default theme: phosphor-green dark. */
export const DEFAULT_THEME = "phosphor-green";

/**
 * Activate a theme by setting `data-theme` on the document root.
 *
 * @param {string} [name] Theme name; defaults to DEFAULT_THEME.
 */
export function applyTheme(name = DEFAULT_THEME) {
  document.documentElement.setAttribute("data-theme", name);
}
