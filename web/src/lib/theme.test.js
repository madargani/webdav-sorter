import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  applyTheme,
  DEFAULT_THEME,
  getStoredTheme,
  setTheme,
  THEMES,
  THEME_KEY,
} from "./theme.js";

// The theme mechanism (spec #10): the active theme is driven by a
// `data-theme` attribute on the document root. External behavior only —
// what lands on <html>, never styles or classes.

describe("applyTheme", () => {
  it("sets the data-theme attribute on the document root", () => {
    applyTheme("amber-dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("amber-dark");
  });

  it("applies the default theme (phosphor-green dark) when no name is given", () => {
    applyTheme();
    expect(document.documentElement.getAttribute("data-theme")).toBe(DEFAULT_THEME);
    expect(DEFAULT_THEME).toBe("phosphor-green");
  });
});

describe("shipped themes (ticket #14)", () => {
  it("offers exactly phosphor-green, amber dark, and paper light", () => {
    expect(THEMES.map((theme) => theme.name)).toEqual([
      "phosphor-green",
      "amber-dark",
      "paper-light",
    ]);
    // Each shipped theme carries a human-readable label for the selector.
    for (const theme of THEMES) {
      expect(typeof theme.label).toBe("string");
      expect(theme.label.length).toBeGreaterThan(0);
    }
  });

  it("setTheme applies the theme to the document root and persists it via the storage seam", () => {
    setTheme("amber-dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("amber-dark");
    expect(JSON.parse(localStorage.getItem(THEME_KEY))).toBe("amber-dark");
  });

  it("getStoredTheme returns the stored choice, or the default when absent or unknown", () => {
    localStorage.setItem(THEME_KEY, JSON.stringify("paper-light"));
    expect(getStoredTheme()).toBe("paper-light");

    localStorage.removeItem(THEME_KEY);
    expect(getStoredTheme()).toBe(DEFAULT_THEME);

    localStorage.setItem(THEME_KEY, JSON.stringify("neon-pink"));
    expect(getStoredTheme()).toBe(DEFAULT_THEME);
  });

  it("defines all 16 slots in every shipped theme block of index.css", () => {
    const css = readFileSync(join(process.cwd(), "src/index.css"), "utf8");
    const slots = [
      "bg",
      "bg-raised",
      "fg",
      "fg-muted",
      "fg-bright",
      "border",
      "border-strong",
      "focus",
      "primary",
      "primary-fg",
      "accent",
      "success",
      "warning",
      "danger",
      "danger-fg",
      "overlay",
    ];
    for (const theme of THEMES) {
      const block = css.match(
        new RegExp(`\\[data-theme="${theme.name}"\\]\\s*\\{([\\s\\S]*?)\\n\\}`),
      );
      expect(block, `missing [data-theme="${theme.name}"] block`).not.toBeNull();
      for (const slot of slots) {
        expect(block[1], `${theme.name} is missing the ${slot} slot`).toContain(
          `--color-${slot}:`,
        );
      }
    }
  });
});
