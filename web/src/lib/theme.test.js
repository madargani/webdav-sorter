import { describe, expect, it } from "vitest";
import { applyTheme, DEFAULT_THEME } from "./theme.js";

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
