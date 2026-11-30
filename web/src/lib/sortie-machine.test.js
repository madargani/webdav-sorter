// Sortie machine behavior tests (issue #3, terms: see GLOSSARY.md). The
// machine is pure: it derives which Asset is on screen from the
// oldest-first Asset list plus the Decisions, and computes what Back
// revokes. Persistence happens elsewhere. The queue mixes Photos and
// Videos — nothing about a Video makes it second-class (issue #19).

import { describe, it, expect } from "vitest";
import {
  currentAsset,
  previousDecidedAsset,
  revokePreviousDecision,
  allDecided,
} from "./sortie-machine.js";

const assets = [
  { path: "/Photos/a.jpg", name: "a.jpg" },
  { path: "/Photos/clip.mp4", name: "clip.mp4" },
  { path: "/Photos/c.jpg", name: "c.jpg" },
];

describe("currentAsset", () => {
  it("is the first Asset with no Decision — already-decided Assets are never re-shown", () => {
    const decisions = { "/Photos/a.jpg": { type: "skip", decidedAt: "…" } };
    expect(currentAsset(assets, decisions)?.path).toBe("/Photos/clip.mp4");
  });

  it("is the first Asset when nothing is decided", () => {
    expect(currentAsset(assets, {})?.path).toBe("/Photos/a.jpg");
  });

  it("is null when every Asset has a Decision", () => {
    const decisions = Object.fromEntries(
      assets.map((asset) => [asset.path, { type: "skip" }]),
    );
    expect(currentAsset(assets, decisions)).toBeNull();
  });
});

describe("Back", () => {
  it("revokes the previous Asset's Decision — a Skip included — reopening that Asset", () => {
    const decisions = {
      "/Photos/a.jpg": { type: "move", destination: { path: "/Archive", name: "Archive" } },
      "/Photos/clip.mp4": { type: "skip" },
    };
    expect(previousDecidedAsset(assets, decisions)?.path).toBe("/Photos/clip.mp4");

    const revoked = revokePreviousDecision(assets, decisions);
    expect(revoked).not.toHaveProperty("/Photos/clip.mp4");
    expect(revoked).toHaveProperty("/Photos/a.jpg");
    expect(currentAsset(assets, revoked)?.path).toBe("/Photos/clip.mp4");
  });

  it("is unavailable at the first Asset (nothing decided yet)", () => {
    expect(previousDecidedAsset(assets, {})).toBeNull();
    expect(revokePreviousDecision(assets, {})).toEqual({});
  });

  it("walks further back one Decision at a time", () => {
    const decisions = {
      "/Photos/a.jpg": { type: "skip" },
      "/Photos/clip.mp4": { type: "skip" },
    };
    const once = revokePreviousDecision(assets, decisions);
    expect(currentAsset(assets, once)?.path).toBe("/Photos/clip.mp4");
    const twice = revokePreviousDecision(assets, once);
    expect(currentAsset(assets, twice)?.path).toBe("/Photos/a.jpg");
  });
});

describe("Done", () => {
  it("a Sortie is settled only when every Asset has a Decision; unseen Assets keep Skip semantics by simply staying undecided", () => {
    expect(allDecided(assets, {})).toBe(false);
    expect(
      allDecided(assets, {
        "/Photos/a.jpg": { type: "skip" },
        "/Photos/clip.mp4": { type: "skip" },
      }),
    ).toBe(false);
    expect(
      allDecided(assets, {
        "/Photos/a.jpg": { type: "skip" },
        "/Photos/clip.mp4": { type: "skip" },
        "/Photos/c.jpg": { type: "skip" },
      }),
    ).toBe(true);
  });

  it("an empty Source Folder is not auto-Done; the user chooses to end it", () => {
    expect(allDecided([], {})).toBe(false);
  });
});
