import { describe, it, expect } from "vitest";
import { readJson, writeJson, removeKey } from "./storage.js";

describe("storage", () => {
  it("round-trips a JSON value", () => {
    writeJson("k", { a: 1 });
    expect(readJson("k")).toEqual({ a: 1 });
  });

  it("returns null for a missing key", () => {
    expect(readJson("missing")).toBeNull();
  });

  it("returns null instead of throwing on corrupt JSON", () => {
    localStorage.setItem("bad", "{not json");
    expect(readJson("bad")).toBeNull();
  });

  it("removeKey deletes the key", () => {
    writeJson("k", 1);
    removeKey("k");
    expect(readJson("k")).toBeNull();
  });
});
