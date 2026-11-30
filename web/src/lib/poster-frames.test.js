// Poster Frame loader behavior tests (issue #19). A Video's Poster Frame
// is fetched as a blob with credentials and rendered via an object URL —
// the same contract as the Thumbnail loader (lib/thumbnails.js). Any
// failure — unsupported format, non-200, network error, render error —
// means no preview, never a thrown error.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { createPosterFrameLoader } from "./poster-frames.js";

const video = (over = {}) => ({
  path: "/Photos/clip.mp4",
  name: "clip.mp4",
  etag: '"abc"',
  ...over,
});

function posterResponse({ ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    blob: async () => new Blob(["webp-bytes"], { type: "image/webp" }),
  };
}

beforeEach(() => {
  // jsdom does not implement object URLs; the loader's contract is only
  // "hand back a URL string and let the caller release it".
  URL.createObjectURL = vi.fn(() => "blob:poster-1");
});

describe("createPosterFrameLoader", () => {
  it("fetches /poster with the Authorization header, base, assetPath and etag", async () => {
    const fetchImpl = vi.fn(async () => posterResponse());
    const load = createPosterFrameLoader({
      serverUrl: "https://dav.example.com/",
      username: "alice",
      password: "secret",
      fetchImpl,
    });

    expect(await load(video())).toBe("blob:poster-1");

    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      "/poster?base=https%3A%2F%2Fdav.example.com%2F" +
        "&assetPath=%2FPhotos%2Fclip.mp4&etag=%22abc%22",
    );
    expect(options.headers.Authorization).toMatch(/^Basic /);
  });

  it("omits the etag param when the server sent no ETag", async () => {
    const fetchImpl = vi.fn(async () => posterResponse());
    const load = createPosterFrameLoader({
      serverUrl: "https://dav.example.com/",
      username: "a",
      password: "b",
      fetchImpl,
    });

    await load(video({ etag: null }));

    expect(fetchImpl.mock.calls[0][0]).not.toContain("etag");
  });

  it("answers null without fetching for Photos (Poster Frames are for Videos)", async () => {
    const fetchImpl = vi.fn();
    const load = createPosterFrameLoader({
      serverUrl: "https://dav.example.com/",
      username: "a",
      password: "b",
      fetchImpl,
    });

    expect(await load(video({ path: "/Photos/a.jpg", name: "a.jpg" }))).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("answers null for any non-200 poster response (415, 401, 5xx)", async () => {
    const load = createPosterFrameLoader({
      serverUrl: "https://dav.example.com/",
      username: "a",
      password: "b",
      fetchImpl: vi.fn(async () => posterResponse({ ok: false, status: 415 })),
    });

    expect(await load(video())).toBeNull();
  });

  it("answers null when the poster fetch rejects (network error)", async () => {
    const load = createPosterFrameLoader({
      serverUrl: "https://dav.example.com/",
      username: "a",
      password: "b",
      fetchImpl: vi.fn(async () => {
        throw new Error("network down");
      }),
    });

    expect(await load(video())).toBeNull();
  });

  it("answers null when the blob cannot be turned into an object URL", async () => {
    URL.createObjectURL = vi.fn(() => {
      throw new Error("no object urls");
    });
    const load = createPosterFrameLoader({
      serverUrl: "https://dav.example.com/",
      username: "a",
      password: "b",
      fetchImpl: vi.fn(async () => posterResponse()),
    });

    expect(await load(video())).toBeNull();
  });
});
