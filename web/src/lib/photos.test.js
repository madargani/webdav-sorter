import { describe, it, expect } from "vitest";
import {
  PHOTO_EXTENSIONS,
  filterPhotos,
  isPhoto,
  prepareSortie,
  sortPhotosOldestFirst,
  supportsThumbnail,
} from "./photos.js";

function photo(name, lastModified = "2024-01-01T00:00:00.000Z") {
  return {
    name,
    path: `/photos/${name}`,
    isFolder: false,
    lastModified,
    etag: null,
    size: 100,
  };
}

describe("isPhoto", () => {
  it.each(["a.jpg", "b.JPEG", "c.png", "d.webp", "e.gif", "f.tiff", "g.heic", "h.heif"])(
    "accepts Sortie photo format %s",
    (name) => {
      expect(isPhoto(name)).toBe(true);
    }
  );

  it.each(["clip.mp4", "notes.txt", "folder", "archive.zip", "photo.raw"])(
    "rejects non-photo %s",
    (name) => {
      expect(isPhoto(name)).toBe(false);
    }
  );

  it("treats RAW files as sortable photos without a Thumbnail", () => {
    expect(isPhoto("IMG_1234.CR2")).toBe(true);
    expect(isPhoto("IMG_1234.NEF")).toBe(true);
    expect(supportsThumbnail("IMG_1234.CR2")).toBe(false);
    expect(supportsThumbnail("IMG_1234.JPG")).toBe(true);
  });

  it("accepts a listing entry as well as a name", () => {
    expect(isPhoto(photo("sunset.webp"))).toBe(true);
    expect(isPhoto(photo("readme.md"))).toBe(false);
  });
});

describe("sortPhotosOldestFirst", () => {
  it("orders by last-modified oldest first without mutating the input", () => {
    const input = [
      photo("newest.jpg", "2024-03-01T00:00:00.000Z"),
      photo("undated.jpg", null),
      photo("oldest.jpg", "2024-01-01T00:00:00.000Z"),
      photo("middle.jpg", "2024-02-01T00:00:00.000Z"),
    ];
    const original = [...input];

    const sorted = sortPhotosOldestFirst(input);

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
    const sorted = sortPhotosOldestFirst([
      photo("first.jpg", when),
      photo("second.jpg", when),
      photo("third.jpg", when),
    ]);

    expect(sorted.map((entry) => entry.name)).toEqual([
      "first.jpg",
      "second.jpg",
      "third.jpg",
    ]);
  });
});

describe("prepareSortie", () => {
  it("keeps only photos and orders them oldest first", () => {
    const folder = {
      name: "Day 1",
      path: "/photos/Day 1",
      isFolder: true,
      lastModified: "2023-01-01T00:00:00.000Z",
      etag: null,
      size: null,
    };
    const entries = [
      photo("b.jpg", "2024-02-01T00:00:00.000Z"),
      photo("a.png", "2024-01-01T00:00:00.000Z"),
      folder,
      photo("clip.mp4", "2023-06-01T00:00:00.000Z"),
      photo("IMG_1.CR3", "2024-03-01T00:00:00.000Z"),
    ];

    expect(prepareSortie(entries).map((entry) => entry.name)).toEqual([
      "a.png",
      "b.jpg",
      "IMG_1.CR3",
    ]);
    expect(filterPhotos(entries).map((entry) => entry.name)).toEqual([
      "b.jpg",
      "a.png",
      "IMG_1.CR3",
    ]);
    expect(PHOTO_EXTENSIONS.has(".jpeg")).toBe(true);
  });
});
