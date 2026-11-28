import { describe, it, expect } from "vitest";
import {
  CONNECTION_KEY,
  createSortie,
  saveSortie,
  loadSortie,
  clearSortie,
  recordDecision,
  revokeDecision,
  reconcileDecisions,
  sortieKey,
} from "./sortie-store.js";

const SERVER = "https://dav.example.com/remote.php/dav/files/alice/";
const OTHER_SERVER = "https://other.example.com/dav/";

describe("sortie key", () => {
  it("isolates by normalized baseUrl and source folder path", () => {
    expect(sortieKey("https://DAV.example.com/dav/", "/Photos")).toBe(
      sortieKey("https://dav.example.com/dav", "/Photos"),
    );
    expect(sortieKey(SERVER, "/Photos")).not.toBe(sortieKey(SERVER, "/Videos"));
    expect(sortieKey(SERVER, "/Photos")).not.toBe(sortieKey(OTHER_SERVER, "/Photos"));
  });
});

describe("createSortie / save / load / clear", () => {
  it("round-trips a new sortie", () => {
    const sortie = createSortie({
      baseUrl: SERVER,
      username: "alice",
      sourceFolder: { path: "/Photos", name: "Photos" },
    });
    saveSortie(sortie);

    const loaded = loadSortie(SERVER, "/Photos");
    expect(loaded.sourceFolder).toEqual({ path: "/Photos", name: "Photos" });
    expect(loaded.server).toEqual({ baseUrl: "https://dav.example.com/remote.php/dav/files/alice/", username: "alice" });
    expect(loaded.decisions).toEqual({});
    expect(loaded.version).toBe(1);
  });

  it("normalizes the stored key's baseUrl", () => {
    const sortie = createSortie({
      baseUrl: "https://DAV.example.com/dav",
      username: "alice",
      sourceFolder: { path: "/Photos", name: "Photos" },
    });
    saveSortie(sortie);
    expect(loadSortie("https://dav.example.com/dav/", "/Photos")).not.toBeNull();
  });

  it("keeps sorties from different servers or folders separate", () => {
    saveSortie(
      createSortie({ baseUrl: SERVER, username: "a", sourceFolder: { path: "/Photos", name: "Photos" } }),
    );
    saveSortie(
      createSortie({ baseUrl: OTHER_SERVER, username: "b", sourceFolder: { path: "/Photos", name: "Photos" } }),
    );
    saveSortie(
      createSortie({ baseUrl: SERVER, username: "a", sourceFolder: { path: "/Videos", name: "Videos" } }),
    );

    expect(loadSortie(SERVER, "/Photos").server.username).toBe("a");
    expect(loadSortie(OTHER_SERVER, "/Photos").server.username).toBe("b");
    expect(loadSortie(SERVER, "/Videos").sourceFolder.name).toBe("Videos");
  });

  it("never persists the password", () => {
    const sortie = createSortie({
      baseUrl: SERVER,
      username: "alice",
      password: "hunter2",
      sourceFolder: { path: "/Photos", name: "Photos" },
    });
    saveSortie(sortie);
    const raw = localStorage.getItem(sortieKey(SERVER, "/Photos"));
    expect(raw).not.toContain("hunter2");
    expect(Object.keys(JSON.parse(raw))).toEqual([
      "version",
      "server",
      "sourceFolder",
      "decisions",
      "createdAt",
      "updatedAt",
    ]);
  });

  it("clearSortie removes only the targeted sortie", () => {
    saveSortie(createSortie({ baseUrl: SERVER, username: "a", sourceFolder: { path: "/Photos", name: "Photos" } }));
    saveSortie(createSortie({ baseUrl: SERVER, username: "a", sourceFolder: { path: "/Videos", name: "Videos" } }));
    clearSortie(SERVER, "/Photos");
    expect(loadSortie(SERVER, "/Photos")).toBeNull();
    expect(loadSortie(SERVER, "/Videos")).not.toBeNull();
  });

  it("loadSortie returns null for a missing sortie or corrupt JSON", () => {
    expect(loadSortie(SERVER, "/Nope")).toBeNull();
    localStorage.setItem(sortieKey(SERVER, "/Photos"), "{broken");
    expect(loadSortie(SERVER, "/Photos")).toBeNull();
  });
});

describe("recordDecision", () => {
  it("persists a decision synchronously and timestamps it", () => {
    let sortie = createSortie({ baseUrl: SERVER, username: "a", sourceFolder: { path: "/Photos", name: "Photos" } });
    saveSortie(sortie);

    sortie = recordDecision(sortie, "Photos/a.jpg", {
      type: "move",
      destination: { path: "/Archive", name: "Archive" },
    });
    sortie = recordDecision(sortie, "Photos/b.heic", { type: "skip" });

    const loaded = loadSortie(SERVER, "/Photos");
    expect(loaded.decisions["Photos/a.jpg"]).toEqual({
      type: "move",
      destination: { path: "/Archive", name: "Archive" },
      decidedAt: expect.any(String),
    });
    expect(loaded.decisions["Photos/b.heic"].type).toBe("skip");
    expect(new Date(loaded.decisions["Photos/b.heic"].decidedAt).toString()).not.toBe("Invalid Date");
  });

  it("overwrites a previous decision for the same path", () => {
    let sortie = createSortie({ baseUrl: SERVER, username: "a", sourceFolder: { path: "/Photos", name: "Photos" } });
    sortie = recordDecision(sortie, "Photos/a.jpg", {
      type: "move",
      destination: { path: "/Archive", name: "Archive" },
    });
    sortie = recordDecision(sortie, "Photos/a.jpg", { type: "skip" });
    expect(loadSortie(SERVER, "/Photos").decisions["Photos/a.jpg"].type).toBe("skip");
  });
});

describe("revokeDecision", () => {
  it("removes one path's Decision and persists it synchronously", () => {
    let sortie = createSortie({ baseUrl: SERVER, username: "a", sourceFolder: { path: "/Photos", name: "Photos" } });
    sortie = recordDecision(sortie, "Photos/a.jpg", { type: "skip" });
    sortie = recordDecision(sortie, "Photos/b.jpg", { type: "skip" });

    const updated = revokeDecision(sortie, "Photos/a.jpg");

    expect(updated.decisions["Photos/a.jpg"]).toBeUndefined();
    expect(updated.decisions["Photos/b.jpg"].type).toBe("skip");
    expect(loadSortie(SERVER, "/Photos").decisions).toEqual(updated.decisions);
    expect(new Date(updated.updatedAt).toString()).not.toBe("Invalid Date");
  });
});

describe("reconcileDecisions", () => {
  it("keeps decisions for listed paths and reports the dropped count", () => {
    const stored = {
      "Photos/a.jpg": { type: "skip", decidedAt: "2026-01-01T00:00:00.000Z" },
      "Photos/b.jpg": { type: "move", destination: { path: "/Archive", name: "Archive" }, decidedAt: "2026-01-01T00:00:00.000Z" },
      "Photos/gone.jpg": { type: "skip", decidedAt: "2026-01-01T00:00:00.000Z" },
    };
    const { decisions, droppedCount } = reconcileDecisions(stored, ["Photos/a.jpg", "Photos/b.jpg"]);
    expect(droppedCount).toBe(1);
    expect(Object.keys(decisions)).toEqual(["Photos/a.jpg", "Photos/b.jpg"]);
  });

  it("returns everything when all paths are present", () => {
    const stored = { "Photos/a.jpg": { type: "skip", decidedAt: "x" } };
    const result = reconcileDecisions(stored, ["Photos/a.jpg", "Photos/other.jpg"]);
    expect(result.droppedCount).toBe(0);
    expect(result.decisions).toEqual(stored);
  });
});

describe("connection memory", () => {
  it("uses the agreed localStorage key shape", () => {
    expect(CONNECTION_KEY).toBe("webdav-sorter:connection:v1");
  });
});
