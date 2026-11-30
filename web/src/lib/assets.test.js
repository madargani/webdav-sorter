// Asset filtering tests (issue #19, terms: see GLOSSARY.md). The sortable
// thing is an Asset — either a Photo or a Video — so a mixed-media Source
// Folder sorts in one Sortie.

import { describe, it, expect } from "vitest";
import {
  ASSET_EXTENSIONS,
  PHOTO_EXTENSIONS,
  VIDEO_EXTENSIONS,
  filterAssets,
  isAsset,
  isPhoto,
  isVideo,
  prepareSortie,
  sortAssetsOldestFirst,
  supportsThumbnail,
  supportsPosterFrame,
} from "./assets.js";

function asset(name, lastModified = "2024-01-01T00:00:00.000Z") {
  return {
    name,
    path: `/photos/${name}`,
    isFolder: false,
    lastModified,
    etag: null,
    size: 100,
  };
}

describe("isAsset", () => {
  it.each(["a.jpg", "b.JPEG", "c.png", "d.webp", "e.gif", "f.tiff", "g.heic", "h.heif"])(
    "accepts Photo format %s",
    (name) => {
      expect(isAsset(name)).toBe(true);
      expect(isPhoto(name)).toBe(true);
      expect(isVideo(name)).toBe(false);
    },
  );

  it.each(["clip.mp4", "clip.MOV", "clip.m4v", "clip.webm", "clip.mkv", "clip.AVI"])(
    "accepts Video format %s",
    (name) => {
      expect(isAsset(name)).toBe(true);
      expect(isVideo(name)).toBe(true);
      expect(isPhoto(name)).toBe(false);
    },
  );

  it.each(["notes.txt", "folder", "archive.zip", "photo.raw", "clip.wmv", "clip.flv"])(
    "rejects non-Asset %s",
    (name) => {
      expect(isAsset(name)).toBe(false);
    },
  );

  it("treats RAW files as sortable Photos without a Thumbnail", () => {
    expect(isAsset("IMG_1234.CR2")).toBe(true);
    expect(isAsset("IMG_1234.NEF")).toBe(true);
    expect(supportsThumbnail("IMG_1234.CR2")).toBe(false);
    expect(supportsThumbnail("IMG_1234.JPG")).toBe(true);
    expect(supportsPosterFrame("IMG_1234.JPG")).toBe(false);
  });

  it("accepts a listing entry as well as a name", () => {
    expect(isAsset(asset("sunset.webp"))).toBe(true);
    expect(isAsset(asset("readme.md"))).toBe(false);
  });
});

describe("preview support", () => {
  it("Photos get a Thumbnail; Videos get a Poster Frame", () => {
    expect(supportsThumbnail("IMG_0001.jpg")).toBe(true);
    expect(supportsThumbnail("clip.mp4")).toBe(false);
    expect(supportsPosterFrame("clip.mp4")).toBe(true);
    expect(supportsPosterFrame("IMG_0001.jpg")).toBe(false);
  });

  it("exposes the extension sets", () => {
    expect(PHOTO_EXTENSIONS.has(".jpeg")).toBe(true);
    expect(VIDEO_EXTENSIONS.has(".mp4")).toBe(true);
    expect(ASSET_EXTENSIONS.has(".jpg")).toBe(true);
    expect(ASSET_EXTENSIONS.has(".webm")).toBe(true);
    expect(ASSET_EXTENSIONS.has(".txt")).toBe(false);
  });
});

describe("sortAssetsOldestFirst", () => {
  it("orders by last-modified oldest first without mutating the input", () => {
    const input = [
      asset("newest.jpg", "2024-03-01T00:00:00.000Z"),
      asset("undated.jpg", null),
      asset("oldest.jpg", "2024-01-01T00:00:00.000Z"),
      asset("middle.jpg", "2024-02-01T00:00:00.000Z"),
    ];
    const original = [...input];

    const sorted = sortAssetsOldestFirst(input);

    expect(sorted.map((entry) => entry.name)).toEqual([
      "oldest.jpg",
      "middle.jpg",
      "newest.jpg",
      "undated.jpg",
    ]);
    expect(input).toEqual(original);
  });

  it("keeps the input order for equal timestamps", () => {
    const when = "2024-01-01T00:00:00.000Z";
    const sorted = sortAssetsOldestFirst([
      asset("first.jpg", when),
      asset("second.jpg", when),
      asset("third.jpg", when),
    ]);

    expect(sorted.map((entry) => entry.name)).toEqual([
      "first.jpg",
      "second.jpg",
      "third.jpg",
    ]);
  });
});

describe("prepareSortie", () => {
  it("keeps Photos and Videos, oldest first regardless of kind", () => {
    const folder = {
      name: "Day 1",
      path: "/photos/Day 1",
      isFolder: true,
      lastModified: "2023-01-01T00:00:00.000Z",
      etag: null,
      size: null,
    };
    const entries = [
      asset("b.jpg", "2024-02-01T00:00:00.000Z"),
      asset("a.png", "2024-01-01T00:00:00.000Z"),
      folder,
      asset("clip.mp4", "2023-06-01T00:00:00.000Z"),
      asset("IMG_1.CR3", "2024-03-01T00:00:00.000Z"),
      asset("clip2.mov", "2024-01-15T00:00:00.000Z"),
      asset("notes.txt", "2020-01-01T00:00:00.000Z"),
    ];

    expect(prepareSortie(entries).map((entry) => entry.name)).toEqual([
      "clip.mp4",
      "a.png",
      "clip2.mov",
      "b.jpg",
      "IMG_1.CR3",
    ]);
    expect(filterAssets(entries).map((entry) => entry.name)).toEqual([
      "b.jpg",
      "a.png",
      "clip.mp4",
      "IMG_1.CR3",
      "clip2.mov",
    ]);
  });
});
