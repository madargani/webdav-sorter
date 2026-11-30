// Metadata loader behavior tests (issue #20). The loader mirrors the
// Thumbnail loader's contract (lib/thumbnails.js): fetch with
// credentials, never throw, degrade to absent fields — here to null,
// meaning "no recorded facts; the panel falls back to what it has".

import { describe, it, expect, vi } from "vitest";
import {
  createMetadataLoader,
  resolveDateTaken,
  formatCoordinates,
  formatDuration,
  mapLinkFor,
} from "./metadata.js";

const asset = (over = {}) => ({
  path: "/Photos/a.jpg",
  name: "a.jpg",
  etag: '"abc"',
  lastModified: "Fri, 02 Jan 2026 10:00:00 GMT",
  ...over,
});

function metaResponse(body, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => body };
}

describe("createMetadataLoader", () => {
  it("fetches /meta with the Authorization header, base, assetPath and etag", async () => {
    const fetchImpl = vi.fn(async () =>
      metaResponse({ kind: "photo", dateTaken: "2026-01-01T10:00:00.000Z" }),
    );
    const load = createMetadataLoader({
      serverUrl: "https://dav.example.com/",
      username: "alice",
      password: "secret",
      fetchImpl,
    });

    expect(await load(asset())).toEqual({
      kind: "photo",
      dateTaken: "2026-01-01T10:00:00.000Z",
    });

    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      "/meta?base=https%3A%2F%2Fdav.example.com%2F" +
        "&assetPath=%2FPhotos%2Fa.jpg&etag=%22abc%22",
    );
    expect(options.headers.Authorization).toMatch(/^Basic /);
  });

  it("answers metadata for Assets without Thumbnails too (RAW Photos)", async () => {
    const fetchImpl = vi.fn(async () => metaResponse({ kind: "photo" }));
    const load = createMetadataLoader({
      serverUrl: "https://dav.example.com/",
      username: "a",
      password: "b",
      fetchImpl,
    });

    expect(await load(asset({ path: "/Photos/r.cr2", name: "r.cr2" }))).toEqual({
      kind: "photo",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("answers null for any non-200 response", async () => {
    const load = createMetadataLoader({
      serverUrl: "https://dav.example.com/",
      username: "a",
      password: "b",
      fetchImpl: vi.fn(async () => metaResponse(null, { ok: false, status: 502 })),
    });

    expect(await load(asset())).toBeNull();
  });

  it("answers null when the fetch rejects (network error)", async () => {
    const load = createMetadataLoader({
      serverUrl: "https://dav.example.com/",
      username: "a",
      password: "b",
      fetchImpl: vi.fn(async () => {
        throw new Error("network down");
      }),
    });

    expect(await load(asset())).toBeNull();
  });

  it("answers null when the response is not a JSON object", async () => {
    const load = createMetadataLoader({
      serverUrl: "https://dav.example.com/",
      username: "a",
      password: "b",
      fetchImpl: vi.fn(async () => metaResponse("no metadata for this file\n")),
    });

    expect(await load(asset())).toBeNull();
  });
});

describe("resolveDateTaken (spec: date policy)", () => {
  it("prefers the recorded capture date, labeled as recorded", () => {
    expect(
      resolveDateTaken({ dateTaken: "2026-01-01T10:00:00.000Z" }, asset()),
    ).toEqual({ iso: "2026-01-01T10:00:00.000Z", source: "recorded" });
  });

  it("falls back to the file's modification time, labeled honestly", () => {
    expect(resolveDateTaken({ kind: "photo" }, asset())).toEqual({
      iso: "2026-01-02T10:00:00.000Z",
      source: "file",
    });
  });

  it("answers null when neither source has a date", () => {
    expect(resolveDateTaken(null, asset({ lastModified: null }))).toBeNull();
    expect(resolveDateTaken({ kind: "video" }, asset({ lastModified: "not a date" }))).toBeNull();
  });
});

describe("formatCoordinates", () => {
  it("formats decimal degrees to five places", () => {
    expect(formatCoordinates({ latitude: 48.505, longitude: 2.21 })).toBe(
      "48.50500, 2.21000",
    );
    expect(formatCoordinates({ latitude: -33.865, longitude: -151.2094 })).toBe(
      "-33.86500, -151.20940",
    );
  });

  it("answers null for non-numeric coordinates", () => {
    expect(formatCoordinates({ latitude: NaN, longitude: 2 })).toBeNull();
    expect(formatCoordinates(undefined)).toBeNull();
  });
});

describe("formatDuration", () => {
  it("renders seconds and minutes plainly", () => {
    expect(formatDuration(12.5)).toBe("0:12");
    expect(formatDuration(754)).toBe("12:34");
  });

  it("renders hours once they exist", () => {
    expect(formatDuration(3725)).toBe("1:02:05");
  });

  it("answers null for a missing or nonsensical duration", () => {
    expect(formatDuration(null)).toBeNull();
    expect(formatDuration(-1)).toBeNull();
  });
});

describe("mapLinkFor", () => {
  it("builds an external map link client-side — no geocoding, no tiles", () => {
    expect(mapLinkFor({ latitude: 48.505, longitude: 2.21 })).toBe(
      "https://www.openstreetmap.org/?mlat=48.505&mlon=2.21#map=17/48.505/2.21",
    );
  });

  it("answers null without coordinates", () => {
    expect(mapLinkFor(null)).toBeNull();
  });
});
