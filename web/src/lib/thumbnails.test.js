// Thumbnail loader behavior tests (issue #3). An <img src="/thumb"> cannot
// carry the Authorization header, so thumbnails are fetched as blobs with
// credentials and rendered via object URLs. Any failure — unsupported
// format, non-200, network error, render error — means no preview, never
// a thrown error.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { createThumbnailLoader } from "./thumbnails.js";

const photo = (over = {}) => ({
  path: "/Photos/a.jpg",
  name: "a.jpg",
  etag: '"abc"',
  ...over,
});

function jsonResponse({ ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    blob: async () => new Blob(["webp-bytes"], { type: "image/webp" }),
  };
}

beforeEach(() => {
  // jsdom does not implement object URLs; the loader's contract is only
  // "hand back a URL string and let the caller release it".
  URL.createObjectURL = vi.fn(() => "blob:thumb-1");
});

describe("createThumbnailLoader", () => {
  it("fetches /thumb with the Authorization header, base, photoPath and etag", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse());
    const load = createThumbnailLoader({
      serverUrl: "https://dav.example.com/",
      username: "alice",
      password: "secret",
      fetchImpl,
    });

    expect(await load(photo())).toBe("blob:thumb-1");

    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      "/thumb?base=https%3A%2F%2Fdav.example.com%2F" +
        "&photoPath=%2FPhotos%2Fa.jpg&etag=%22abc%22",
    );
    expect(options.headers.Authorization).toMatch(/^Basic /);
  });

  it("omits the etag param when the server sent no ETag", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse());
    const load = createThumbnailLoader({
      serverUrl: "https://dav.example.com/",
      username: "a",
      password: "b",
      fetchImpl,
    });

    await load(photo({ etag: null }));

    expect(fetchImpl.mock.calls[0][0]).not.toContain("etag");
  });

  it("answers null without fetching for formats without a Thumbnail (RAW)", async () => {
    const fetchImpl = vi.fn();
    const load = createThumbnailLoader({
      serverUrl: "https://dav.example.com/",
      username: "a",
      password: "b",
      fetchImpl,
    });

    expect(await load(photo({ path: "/Photos/r.cr2", name: "r.cr2" }))).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("answers null for any non-200 thumb response (415, 401, 5xx)", async () => {
    const load = createThumbnailLoader({
      serverUrl: "https://dav.example.com/",
      username: "a",
      password: "b",
      fetchImpl: vi.fn(async () => jsonResponse({ ok: false, status: 415 })),
    });

    expect(await load(photo())).toBeNull();
  });

  it("answers null when the thumb fetch rejects (network error)", async () => {
    const load = createThumbnailLoader({
      serverUrl: "https://dav.example.com/",
      username: "a",
      password: "b",
      fetchImpl: vi.fn(async () => {
        throw new Error("network down");
      }),
    });

    expect(await load(photo())).toBeNull();
  });

  it("answers null when the blob cannot be turned into an object URL", async () => {
    URL.createObjectURL = vi.fn(() => {
      throw new Error("no object urls");
    });
    const load = createThumbnailLoader({
      serverUrl: "https://dav.example.com/",
      username: "a",
      password: "b",
      fetchImpl: vi.fn(async () => jsonResponse()),
    });

    expect(await load(photo())).toBeNull();
  });
});
