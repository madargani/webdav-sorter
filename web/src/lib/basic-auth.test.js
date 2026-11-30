// Shared Basic auth encoding tests: one helper (lib/basic-auth.js) behind
// every lib that builds an Authorization value from the connection's
// credentials (playback, metadata, poster-frames).

import { describe, it, expect } from "vitest";
import { encodeBasicAuth } from "./basic-auth.js";

describe("encodeBasicAuth", () => {
  it("encodes the credentials as the Base64 of 'username:password'", () => {
    expect(encodeBasicAuth("alice", "secret")).toBe(btoa("alice:secret"));
  });

  it("handles empty and missing credentials", () => {
    expect(encodeBasicAuth("", "")).toBe(btoa(":"));
    expect(encodeBasicAuth()).toBe(btoa(":"));
  });

  it("encodes non-ASCII credentials as UTF-8, not latin1", () => {
    // "pässword" — UTF-8 bytes, so btoa sees more characters than the
    // string has.
    expect(encodeBasicAuth("u", "pässword")).not.toBe(btoa("u:pässword"));
    expect(encodeBasicAuth("u", "pässword")).toBe("dTpww6Rzc3dvcmQ=");
  });
});
