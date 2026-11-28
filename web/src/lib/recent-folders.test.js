import { describe, it, expect, beforeEach } from "vitest";
import { getRecentFolders, recordRecentFolders } from "./recent-folders.js";

const SERVER = "https://dav.example.com/remote.php/dav/files/alice/";

// Spec (issue #4): the three Destination Folders most recently targeted
// by a confirmed Batch, most-recent first. A Batch runs in queue order,
// so the last destination in the queue is the most recent use; each use
// promotes its folder to slot 1, demoting the rest.
function folder(path, name = path.split("/").filter(Boolean).pop()) {
  return { path, name };
}

beforeEach(() => {
  localStorage.clear();
});

describe("getRecentFolders", () => {
  it("returns an empty list when nothing was recorded for the server", () => {
    expect(getRecentFolders(SERVER)).toEqual([]);
  });

  it("reads back recorded folders, most-recent first", () => {
    recordRecentFolders(SERVER, [folder("/Archive"), folder("/Photos/2024")]);

    const recents = getRecentFolders(SERVER);

    expect(recents).toHaveLength(2);
    expect(recents[0]).toMatchObject({ path: "/Photos/2024", name: "2024" });
    expect(recents[1]).toMatchObject({ path: "/Archive", name: "Archive" });
    expect(typeof recents[0].usedAt).toBe("string");
  });

  it("is isolated per server", () => {
    recordRecentFolders(SERVER, [folder("/Archive")]);

    expect(getRecentFolders("https://other.example.com/")).toEqual([]);
    expect(getRecentFolders(SERVER)).toHaveLength(1);
  });

  it("treats a base URL with and without a trailing slash as the same server", () => {
    recordRecentFolders("https://dav.example.com/remote.php/dav/files/alice/", [
      folder("/Archive"),
    ]);

    expect(getRecentFolders("https://dav.example.com/remote.php/dav/files/alice")).toHaveLength(
      1,
    );
  });

  it("returns an empty list instead of throwing when storage holds bad JSON", () => {
    localStorage.setItem(
      "webdav-sorter:recent:v1:https://dav.example.com/remote.php/dav/files/alice",
      "{not json",
    );

    expect(getRecentFolders(SERVER)).toEqual([]);
  });
});

describe("recordRecentFolders", () => {
  it("ranks destinations in queue order: the last destination is slot 1", () => {
    recordRecentFolders(SERVER, [
      folder("/Archive"),
      folder("/Family"),
      folder("/Trips"),
    ]);

    const recents = getRecentFolders(SERVER);
    expect(recents.map((r) => r.path)).toEqual(["/Trips", "/Family", "/Archive"]);
  });

  it("re-using a folder moves it to slot 1 and demotes the rest", () => {
    recordRecentFolders(SERVER, [folder("/Archive"), folder("/Family")]);

    recordRecentFolders(SERVER, [folder("/Archive")]);

    expect(getRecentFolders(SERVER).map((r) => r.path)).toEqual(["/Archive", "/Family"]);
  });

  it("deduplicates within one batch", () => {
    recordRecentFolders(SERVER, [
      folder("/Archive"),
      folder("/Family"),
      folder("/Archive"),
    ]);

    expect(getRecentFolders(SERVER).map((r) => r.path)).toEqual(["/Archive", "/Family"]);
  });

  it("keeps at most three folders, dropping the least recent", () => {
    recordRecentFolders(SERVER, [
      folder("/Archive"),
      folder("/Family"),
      folder("/Trips"),
    ]);

    recordRecentFolders(SERVER, [folder("/Dump")]);

    expect(getRecentFolders(SERVER).map((r) => r.path)).toEqual([
      "/Dump",
      "/Trips",
      "/Family",
    ]);
  });
});
