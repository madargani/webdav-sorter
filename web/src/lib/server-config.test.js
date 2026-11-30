// Pin state comes from the server (issue #21, ADR 0002): GET /config is
// the single source of truth for the pinned WebDAV base. A failure to
// reach it degrades to unpinned — the user just sees today's Connect.

import { describe, it, expect, vi } from "vitest";
import { loadServerConfig } from "./server-config.js";

function jsonResponse(config) {
  return { ok: true, status: 200, json: async () => config };
}

describe("loadServerConfig", () => {
  it("fetches /config and returns the pinned base", async () => {
    const fetchImpl = vi.fn(async (url) => {
      expect(url).toBe("/config");
      return jsonResponse({ webdavBaseUrl: "https://dav.example.com/remote.php/dav" });
    });
    const config = await loadServerConfig({ fetchImpl });
    expect(config).toEqual({ webdavBaseUrl: "https://dav.example.com/remote.php/dav" });
  });

  it("returns a null pin when the server reports none", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ webdavBaseUrl: null }));
    const config = await loadServerConfig({ fetchImpl });
    expect(config).toEqual({ webdavBaseUrl: null });
  });

  it("degrades to unpinned when /config is unreachable or malformed", async () => {
    const failing = vi.fn(async () => {
      throw new Error("network down");
    });
    expect(await loadServerConfig({ fetchImpl: failing })).toEqual({ webdavBaseUrl: null });

    const notFound = vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }));
    expect(await loadServerConfig({ fetchImpl: notFound })).toEqual({ webdavBaseUrl: null });

    const malformed = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("bad json");
      },
    }));
    expect(await loadServerConfig({ fetchImpl: malformed })).toEqual({ webdavBaseUrl: null });
  });
});
