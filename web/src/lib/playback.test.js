// Playback URL tests (issue #19). A native <video> element cannot attach
// an Authorization header, so playback streams through the proxy's
// /playback route: the WebDAV base, the Asset path, and the Basic
// credentials travel per request in the query string (the proxy stays
// stateless, ADR 0001) and the proxy forwards HTTP Range to the origin
// so seeking works without downloading the whole clip.

import { describe, it, expect } from "vitest";
import { assetPlaybackUrl } from "./playback.js";

const CONNECTION = { serverUrl: "https://dav.example.com/", username: "alice", password: "secret" };

describe("assetPlaybackUrl", () => {
  it("builds a /playback URL carrying base, assetPath and Basic credentials", () => {
    const url = assetPlaybackUrl(CONNECTION, { path: "/Photos/clip.mp4" });
    expect(url).toMatch(/^\/playback\?/);
    const params = new URLSearchParams(url.split("?")[1]);
    expect(params.get("base")).toBe("https://dav.example.com/");
    expect(params.get("assetPath")).toBe("/Photos/clip.mp4");
    expect(params.get("auth")).toBe("Basic YWxpY2U6c2VjcmV0"); // alice:secret
  });

  it("handles empty credentials (an unauthenticated WebDAV server)", () => {
    const url = assetPlaybackUrl(
      { serverUrl: "https://dav.example.com/", username: "", password: "" },
      { path: "/clips/a.mov" },
    );
    expect(url).toContain("assetPath=%2Fclips%2Fa.mov");
    expect(url).toContain("auth=");
  });

  it("encodes special characters in the Asset path so they round-trip", () => {
    const url = assetPlaybackUrl(CONNECTION, { path: "/Photos/Summér clip (1).mp4" });
    const params = new URLSearchParams(url.split("?")[1]);
    expect(params.get("assetPath")).toBe("/Photos/Summér clip (1).mp4");
  });
});
