// Sortie machine behavior tests (issue #3). The machine is pure: it derives
// which photo is on screen from the oldest-first photo list plus the
// Decisions, and computes what Back revokes. Persistence happens elsewhere.

import { describe, it, expect } from "vitest";
import {
  currentPhoto,
  previousDecidedPhoto,
  revokePreviousDecision,
  allDecided,
} from "./sortie-machine.js";

const photos = [
  { path: "/Photos/a.jpg", name: "a.jpg" },
  { path: "/Photos/b.jpg", name: "b.jpg" },
  { path: "/Photos/c.jpg", name: "c.jpg" },
];

describe("currentPhoto", () => {
  it("is the first photo with no Decision — already-decided photos are never re-shown", () => {
    const decisions = { "/Photos/a.jpg": { type: "skip", decidedAt: "…" } };
    expect(currentPhoto(photos, decisions)?.path).toBe("/Photos/b.jpg");
  });

  it("is the first photo when nothing is decided", () => {
    expect(currentPhoto(photos, {})?.path).toBe("/Photos/a.jpg");
  });

  it("is null when every photo has a Decision", () => {
    const decisions = Object.fromEntries(
      photos.map((photo) => [photo.path, { type: "skip" }]),
    );
    expect(currentPhoto(photos, decisions)).toBeNull();
  });
});

describe("Back", () => {
  it("revokes the previous photo's Decision — a Skip included — reopening that photo", () => {
    const decisions = {
      "/Photos/a.jpg": { type: "move", destination: { path: "/Archive", name: "Archive" } },
      "/Photos/b.jpg": { type: "skip" },
    };
    expect(previousDecidedPhoto(photos, decisions)?.path).toBe("/Photos/b.jpg");

    const revoked = revokePreviousDecision(photos, decisions);
    expect(revoked).not.toHaveProperty("/Photos/b.jpg");
    expect(revoked).toHaveProperty("/Photos/a.jpg");
    expect(currentPhoto(photos, revoked)?.path).toBe("/Photos/b.jpg");
  });

  it("is unavailable at the first photo (nothing decided yet)", () => {
    expect(previousDecidedPhoto(photos, {})).toBeNull();
    expect(revokePreviousDecision(photos, {})).toEqual({});
  });

  it("walks further back one Decision at a time", () => {
    const decisions = {
      "/Photos/a.jpg": { type: "skip" },
      "/Photos/b.jpg": { type: "skip" },
    };
    const once = revokePreviousDecision(photos, decisions);
    expect(currentPhoto(photos, once)?.path).toBe("/Photos/b.jpg");
    const twice = revokePreviousDecision(photos, once);
    expect(currentPhoto(photos, twice)?.path).toBe("/Photos/a.jpg");
  });
});

describe("Done", () => {
  it("a Sortie is settled only when every photo has a Decision; unseen photos keep Skip semantics by simply staying undecided", () => {
    expect(allDecided(photos, {})).toBe(false);
    expect(
      allDecided(photos, {
        "/Photos/a.jpg": { type: "skip" },
        "/Photos/b.jpg": { type: "skip" },
      }),
    ).toBe(false);
    expect(
      allDecided(photos, {
        "/Photos/a.jpg": { type: "skip" },
        "/Photos/b.jpg": { type: "skip" },
        "/Photos/c.jpg": { type: "skip" },
      }),
    ).toBe(true);
  });

  it("an empty Source Folder is not auto-Done; the user chooses to end it", () => {
    expect(allDecided([], {})).toBe(false);
  });
});
