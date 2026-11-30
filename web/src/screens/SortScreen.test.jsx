// Sort screen behavior tests (issue #3). Network is mocked at the client's
// `fetchImpl` seam (WebDAV listing) and the thumbnail loader's `fetchImpl`
// seam (/thumb), so the real parsing runs underneath. The harness mirrors
// App's wiring: Decisions live in the parent and persist via onDecide /
// onRevoke.

import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useState } from "react";
import { render, screen, within, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WebDAVClient } from "../lib/webdav.js";
import { createThumbnailLoader } from "../lib/thumbnails.js";
import { createPosterFrameLoader } from "../lib/poster-frames.js";
import { createMetadataLoader } from "../lib/metadata.js";
import { getRecentFolders, recordRecentFolders } from "../lib/recent-folders.js";
import SortScreen from "./SortScreen.jsx";

const SERVER = "https://dav.example.com/remote.php/dav/files/alice/";
const CONNECTION = { serverUrl: SERVER, username: "alice", password: "secret" };
const SOURCE = { path: "/Photos", name: "Photos" };

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  // jsdom lacks object URLs; the screen's contract is to create one per
  // loaded thumbnail and release it when the Asset changes or unmounts.
  URL.createObjectURL = vi.fn(() => `blob:${Math.random()}`);
  URL.revokeObjectURL = vi.fn();
});

// --- WebDAV listing fixtures ---------------------------------------------

function multistatus(requestPath, entries) {
  const self = encodeURIComponent(requestPath).replace(/%2F/g, "/") + "/";
  const responses = [
    `<D:response><D:href>${self}</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`,
    ...entries.map((entry) => {
      const props =
        `<D:resourcetype>${entry.isFolder ? "<D:collection/>" : ""}</D:resourcetype>` +
        (entry.lastModified
          ? `<D:getlastmodified>${entry.lastModified}</D:getlastmodified>`
          : "") +
        (entry.etag ? `<D:getetag>${entry.etag}</D:getetag>` : "") +
        (entry.size != null ? `<D:getcontentlength>${entry.size}</D:getcontentlength>` : "");
      return `<D:response><D:href>${encodeURIComponent(entry.path).replace(/%2F/g, "/")}/</D:href><D:propstat><D:prop>${props}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;
    }),
  ];
  return `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${responses.join("")}</D:multistatus>`;
}

// Oldest first after prepareSortie: a.jpg, b.jpg, c.cr2 (RAW, no preview).
const PHOTOS_XML = multistatus("/Photos", [
  { path: "/Photos/b.jpg", lastModified: "Wed, 02 Jan 2026 10:00:00 GMT", etag: '"b"', size: 2048 },
  { path: "/Photos/c.cr2", lastModified: "Thu, 03 Jan 2026 10:00:00 GMT", etag: '"c"', size: 999999 },
  { path: "/Photos/a.jpg", lastModified: "Fri, 01 Jan 2026 10:00:00 GMT", etag: '"a"', size: 1024 },
  { path: "/Photos/notes.txt", lastModified: "Fri, 01 Jan 2026 09:00:00 GMT", size: 10 },
]);

const ROOT_XML = multistatus("/", [{ path: "/Archive", isFolder: true }]);

function davResponse(xml, status = 207) {
  return { ok: status < 300, status, text: async () => xml };
}

/** fetchImpl routing /dav, /thumb, /poster and /meta by URL. */
function fixtureFetch({ folders = {}, thumbs = {}, posters = {}, metas = {}, thumbResponse } = {}) {
  const davCalls = [];
  const thumbCalls = [];
  const posterCalls = [];
  const metaCalls = [];
  const fetchImpl = vi.fn(async (url) => {
    if (url.startsWith("/thumb?")) {
      thumbCalls.push(url);
      if (thumbResponse) return thumbResponse;
      const params = new URLSearchParams(url.slice("/thumb?".length));
      const respond = thumbs[params.get("photoPath")];
      if (!respond) return { ok: false, status: 404, blob: async () => new Blob() };
      return respond();
    }
    if (url.startsWith("/poster?")) {
      posterCalls.push(url);
      const params = new URLSearchParams(url.slice("/poster?".length));
      const respond = posters[params.get("assetPath")];
      if (!respond) return { ok: false, status: 415, blob: async () => new Blob() };
      return respond();
    }
    if (url.startsWith("/meta?")) {
      metaCalls.push(url);
      const params = new URLSearchParams(url.slice("/meta?".length));
      // A miss means the proxy found nothing: non-200, never an error.
      const respond = metas[params.get("assetPath")];
      if (!respond) return { ok: false, status: 502, json: async () => null };
      return respond;
    }
    davCalls.push(url);
    const path = decodeURIComponent(url.replace(/^\/dav/, "").replace(/\/+$/, "")) || "/";
    const xml = folders[path];
    if (xml === undefined) throw new Error(`no fixture for ${path}`);
    return davResponse(xml);
  });
  return { fetchImpl, davCalls, thumbCalls, posterCalls, metaCalls };
}

const webpResponse = () => ({
  ok: true,
  status: 200,
  blob: async () => new Blob(["webp"], { type: "image/webp" }),
});

// --- Harness: mirrors App's decision wiring ------------------------------

function Harness({ initialDecisions = {}, ...props }) {
  const [decisions, setDecisions] = useState(initialDecisions);
  const decide = (path, decision) => {
    setDecisions((previous) => ({ ...previous, [path]: { ...decision } }));
    props.onDecide(path, decision);
  };
  const revoke = (path) => {
    setDecisions((previous) => {
      const next = { ...previous };
      delete next[path];
      return next;
    });
    props.onRevoke(path);
  };
  return <SortScreen {...props} decisions={decisions} onDecide={decide} onRevoke={revoke} />;
}

function renderSort(overrides = {}, fixtureOptions = {}) {
  const props = {
    client: new WebDAVClient({ serverUrl: SERVER, username: "alice", password: "secret", fetchImpl: fixtureOptions.fetchImpl }),
    connection: CONNECTION,
    sourceFolder: SOURCE,
    recent: [],
    droppedCount: 0,
    onDecide: vi.fn(),
    onRevoke: vi.fn(),
    onDone: vi.fn(),
    ...overrides,
  };
  if (fixtureOptions.fetchImpl && !overrides.thumbLoaderFactory) {
    // Same fixture function routes /dav, /thumb, /poster and /meta.
    props.thumbLoaderFactory = (options) =>
      createThumbnailLoader({ ...options, fetchImpl: fixtureOptions.fetchImpl });
    props.posterLoaderFactory = (options) =>
      createPosterFrameLoader({ ...options, fetchImpl: fixtureOptions.fetchImpl });
    props.metadataLoaderFactory = (options) =>
      createMetadataLoader({ ...options, fetchImpl: fixtureOptions.fetchImpl });
  }
  const rendered = render(<Harness {...props} />);
  return { ...props, ...rendered };
}

function standardFixtures() {
  const { fetchImpl, thumbCalls } = fixtureFetch({
    folders: { "/Photos": PHOTOS_XML, "/": ROOT_XML },
    thumbs: { "/Photos/a.jpg": webpResponse },
  });
  return { fetchImpl, thumbCalls };
}

// --- Tests ---------------------------------------------------------------

describe("SortScreen listing", () => {
  it("lists the Source Folder and shows the oldest Asset first", async () => {
    const { fetchImpl } = standardFixtures();
    renderSort({}, { fetchImpl });

    const card = await screen.findByRole("region", { name: /asset a\.jpg/i });
    expect(card).toHaveTextContent("a.jpg");
    expect(card).toHaveTextContent("1.0 KiB");
    expect(screen.getByText(/1 of 3/)).toBeInTheDocument();
    expect(fetchImpl).toHaveBeenCalledWith(
      "/dav/Photos",
      expect.objectContaining({ method: "PROPFIND" }),
    );
  });

  it("skips already-decided Assets and opens on the first undecided one (resume)", async () => {
    const { fetchImpl } = standardFixtures();
    renderSort(
      { initialDecisions: { "/Photos/a.jpg": { type: "skip", decidedAt: "…" } } },
      { fetchImpl },
    );

    expect(await screen.findByRole("region", { name: /asset b\.jpg/i })).toBeInTheDocument();
  });

  it("shows an error with retry when the Source Folder listing fails", async () => {
    const user = userEvent.setup();
    let broken = true;
    const { fetchImpl } = fixtureFetch({
      folders: {
        "/Photos": PHOTOS_XML,
        "/": ROOT_XML,
      },
    });
    const failing = vi.fn(async (url) => {
      if (url === "/dav/Photos" && broken) return { ok: false, status: 500, text: async () => "" };
      return fetchImpl(url);
    });

    renderSort({}, { fetchImpl: failing });

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn.t list/i);

    broken = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("region", { name: /asset a\.jpg/i })).toBeInTheDocument();
  });
});

describe("SortScreen decisions", () => {
  it("Skip records a skip Decision and advances to the next Asset", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = standardFixtures();
    const { onDecide } = renderSort({}, { fetchImpl });

    await screen.findByRole("region", { name: /asset a\.jpg/i });
    await user.click(screen.getByRole("button", { name: "Skip" }));

    expect(onDecide).toHaveBeenCalledWith("/Photos/a.jpg", { type: "skip" });
    expect(await screen.findByRole("region", { name: /asset b\.jpg/i })).toBeInTheDocument();
  });

  it("choosing a Destination Folder records a move Decision with that folder", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = standardFixtures();
    const { onDecide } = renderSort({}, { fetchImpl });

    await screen.findByRole("region", { name: /asset a\.jpg/i });
    await user.click(screen.getByRole("button", { name: /choose destination folder/i }));

    // The shared DirectoryPicker modal opens with the destination flavor.
    const dialog = await screen.findByRole("dialog", { name: "Choose the Destination Folder" });
    expect(screen.getByRole("heading", { name: "Choose the Destination Folder" })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Archive" }));
    await user.click(within(dialog).getByRole("button", { name: "Set Destination Folder" }));

    expect(onDecide).toHaveBeenCalledWith("/Photos/a.jpg", {
      type: "move",
      destination: { path: "/Archive", name: "Archive" },
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByRole("region", { name: /asset b\.jpg/i })).toBeInTheDocument();
  });

  it("Escape dismisses the Destination Folder picker, leaving the Asset undecided on the same card", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = standardFixtures();
    const { onDecide } = renderSort({}, { fetchImpl });

    await screen.findByRole("region", { name: /asset a\.jpg/i });
    await user.click(screen.getByRole("button", { name: /choose destination folder/i }));
    await screen.findByRole("dialog", { name: "Choose the Destination Folder" });

    await user.keyboard("{Escape}");

    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: /asset a\.jpg/i })).toBeInTheDocument();
  });

  it("the Cancel button dismisses the picker without a Decision", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = standardFixtures();
    const { onDecide } = renderSort({}, { fetchImpl });

    await screen.findByRole("region", { name: /asset a\.jpg/i });
    await user.click(screen.getByRole("button", { name: /choose destination folder/i }));
    const dialog = await screen.findByRole("dialog", { name: "Choose the Destination Folder" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: /asset a\.jpg/i })).toBeInTheDocument();
  });

  it("Back revokes the previous Asset's Decision — a Skip included — and reopens that Asset; disabled at the first Asset", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = standardFixtures();
    const { onRevoke } = renderSort({}, { fetchImpl });

    await screen.findByRole("region", { name: /asset a\.jpg/i });
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Skip" })); // skip a
    await screen.findByRole("region", { name: /asset b\.jpg/i });
    await user.click(screen.getByRole("button", { name: "Skip" })); // skip b

    await screen.findByRole("region", { name: /asset c\.cr2/i });
    await user.click(screen.getByRole("button", { name: "Back" }));

    expect(onRevoke).toHaveBeenCalledWith("/Photos/b.jpg");
    expect(await screen.findByRole("region", { name: /asset b\.jpg/i })).toBeInTheDocument();
  });
});

describe("SortScreen Done", () => {
  it("Done ends the Sortie early; unseen Assets get no Decision (Skip semantics)", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = standardFixtures();
    const { onDecide, onDone } = renderSort({}, { fetchImpl });

    await screen.findByRole("region", { name: /asset a\.jpg/i });
    await user.click(screen.getByRole("button", { name: "Skip" }));
    await screen.findByRole("region", { name: /asset b\.jpg/i });
    await user.click(screen.getByRole("button", { name: "Done" }));

    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDecide).toHaveBeenCalledTimes(1); // only a.jpg; b and c stay undecided
  });

  it("deciding the last Asset is an implicit Done", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = standardFixtures();
    const { onDone } = renderSort({}, { fetchImpl });

    await screen.findByRole("region", { name: /asset a\.jpg/i });
    await user.click(screen.getByRole("button", { name: "Skip" }));
    await screen.findByRole("region", { name: /asset b\.jpg/i });
    await user.click(screen.getByRole("button", { name: "Skip" }));
    await screen.findByRole("region", { name: /asset c\.cr2/i });
    await user.click(screen.getByRole("button", { name: "Skip" }));

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });
});

describe("SortScreen swipe and keyboard", () => {
  it("swiping the Asset card left records a Skip and advances", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = standardFixtures();
    const { onDecide } = renderSort({}, { fetchImpl });

    const card = await screen.findByRole("region", { name: /asset a\.jpg/i });
    await user.pointer([
      { keys: "[MouseLeft>]", target: card, coords: { x: 200, y: 10 } },
      { coords: { x: 80, y: 10 } },
      { keys: "[/MouseLeft]" },
    ]);

    expect(onDecide).toHaveBeenCalledWith("/Photos/a.jpg", { type: "skip" });
    expect(await screen.findByRole("region", { name: /asset b\.jpg/i })).toBeInTheDocument();
  });

  it("a small horizontal drag is not a Decision", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = standardFixtures();
    const { onDecide } = renderSort({}, { fetchImpl });

    const card = await screen.findByRole("region", { name: /asset a\.jpg/i });
    await user.pointer([
      { keys: "[MouseLeft>]", target: card, coords: { x: 200, y: 10 } },
      { coords: { x: 190, y: 10 } },
      { keys: "[/MouseLeft]" },
    ]);

    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: /asset a\.jpg/i })).toBeInTheDocument();
  });

  it("ArrowRight records a Skip and advances", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = standardFixtures();
    const { onDecide } = renderSort({}, { fetchImpl });

    await screen.findByRole("region", { name: /asset a\.jpg/i });
    await user.keyboard("{ArrowRight}");

    expect(onDecide).toHaveBeenCalledWith("/Photos/a.jpg", { type: "skip" });
    expect(await screen.findByRole("region", { name: /asset b\.jpg/i })).toBeInTheDocument();
  });

  it("ArrowLeft is Back: revokes the previous Decision, and does nothing at the first Asset", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = standardFixtures();
    const { onRevoke } = renderSort({}, { fetchImpl });

    await screen.findByRole("region", { name: /asset a\.jpg/i });
    await user.keyboard("{ArrowLeft}");
    expect(onRevoke).not.toHaveBeenCalled();

    await user.keyboard("{ArrowRight}"); // skip a
    await screen.findByRole("region", { name: /asset b\.jpg/i });
    await user.keyboard("{ArrowLeft}");

    expect(onRevoke).toHaveBeenCalledWith("/Photos/a.jpg");
    expect(await screen.findByRole("region", { name: /asset a\.jpg/i })).toBeInTheDocument();
  });
});

describe("SortScreen Recent Folders quick-choose (issue #15)", () => {
  // Most-recent first, as getRecentFolders returns them.
  const RECENT = [
    { path: "/Archive/2026", name: "2026", usedAt: "2026-11-28T10:00:00.000Z" },
    { path: "/Archive", name: "Archive", usedAt: "2026-11-27T10:00:00.000Z" },
  ];

  it("offers Recent Folders on the Sort screen; a click records a Destination Folder Decision without opening the picker", async () => {
    const user = userEvent.setup();
    const { fetchImpl, davCalls } = fixtureFetch({
      folders: { "/Photos": PHOTOS_XML, "/": ROOT_XML },
      thumbs: { "/Photos/a.jpg": webpResponse },
    });
    const { onDecide } = renderSort({ recent: RECENT }, { fetchImpl });

    await screen.findByRole("region", { name: /asset a\.jpg/i });
    const quickChoose = screen.getByRole("region", { name: /recent destination folders/i });
    expect(within(quickChoose).getByRole("button", { name: "2026" })).toBeInTheDocument();
    expect(within(quickChoose).getByRole("button", { name: "Archive" })).toBeInTheDocument();

    await user.click(within(quickChoose).getByRole("button", { name: "Archive" }));

    expect(onDecide).toHaveBeenCalledWith("/Photos/a.jpg", {
      type: "move",
      destination: { path: "/Archive", name: "Archive" },
    });
    // The picker never opened: the only WebDAV listing is the Source
    // Folder's — no tree PROPFIND for the picker's root level.
    expect(davCalls).toEqual(["/dav/Photos"]);
    expect(await screen.findByRole("region", { name: /asset b\.jpg/i })).toBeInTheDocument();
  });

  it("reads Recent Folders through the existing store; choosing never refreshes them (only a confirmed Batch does)", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = standardFixtures();
    recordRecentFolders(SERVER, [{ path: "/Archive", name: "Archive" }]);
    const { onDecide } = renderSort(
      { recent: getRecentFolders(SERVER) }, // App's wiring: the store feeds the screen
      { fetchImpl },
    );

    await screen.findByRole("region", { name: /asset a\.jpg/i });
    await user.click(screen.getByRole("button", { name: "Archive" }));

    expect(onDecide).toHaveBeenCalledWith("/Photos/a.jpg", {
      type: "move",
      destination: { path: "/Archive", name: "Archive" },
    });
    expect(getRecentFolders(SERVER)).toEqual([
      { path: "/Archive", name: "Archive", usedAt: expect.any(String) },
    ]);
  });

  it("shows the empty Recent Destination Folders notice when there are none yet", async () => {
    const { fetchImpl } = standardFixtures();
    renderSort({ recent: [] }, { fetchImpl });

    await screen.findByRole("region", { name: /asset a\.jpg/i });

    const quickChoose = screen.getByRole("region", { name: /recent destination folders/i });
    expect(within(quickChoose).getByText(/no recent destination folders yet/i)).toBeInTheDocument();
  });
});

describe("SortScreen thumbnails", () => {
  it("loads /thumb with the Authorization header and renders the object URL", async () => {
    const { fetchImpl, thumbCalls } = fixtureFetch({
      folders: { "/Photos": PHOTOS_XML, "/": ROOT_XML },
      thumbs: { "/Photos/a.jpg": webpResponse },
    });
    renderSort({}, { fetchImpl });

    const image = await screen.findByRole("img", { name: "a.jpg" });
    expect(image).toHaveAttribute("src", expect.stringMatching(/^blob:/));

    await waitFor(() => expect(thumbCalls).toHaveLength(1));
    expect(thumbCalls[0]).toContain("photoPath=%2FPhotos%2Fa.jpg");
    expect(thumbCalls[0]).toContain("etag=%22a%22");
    expect(URL.createObjectURL).toHaveBeenCalled();
  });

  it("releases the object URL when advancing to the next Asset", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = standardFixtures();
    renderSort({}, { fetchImpl });

    await screen.findByRole("img", { name: "a.jpg" });
    const created = URL.createObjectURL.mock.results.at(-1).value;

    await user.click(screen.getByRole("button", { name: "Skip" }));
    await screen.findByRole("region", { name: /asset b\.jpg/i });

    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith(created));
  });

  it("renders a no-preview card (filename and size) when the thumb fetch fails", async () => {
    const { fetchImpl } = fixtureFetch({
      folders: { "/Photos": PHOTOS_XML, "/": ROOT_XML },
      thumbs: {}, // every /thumb request misses → error response
    });
    renderSort({}, { fetchImpl });

    const card = await screen.findByRole("region", { name: /asset a\.jpg/i });
    await waitFor(() => expect(screen.getByText(/no preview available/i)).toBeInTheDocument());
    expect(card).toHaveTextContent("a.jpg");
    expect(card).toHaveTextContent("1.0 KiB");
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("renders a no-preview card for RAW formats without fetching a thumbnail", async () => {
    const { fetchImpl, thumbCalls } = standardFixtures();
    const user = userEvent.setup();
    renderSort({}, { fetchImpl });

    await screen.findByRole("region", { name: /asset a\.jpg/i });
    await user.click(screen.getByRole("button", { name: "Skip" }));
    await user.click(await screen.findByRole("button", { name: "Skip" })); // skip b too

    const card = await screen.findByRole("region", { name: /asset c\.cr2/i });
    expect(await screen.findByText(/no preview available/i)).toBeInTheDocument();
    expect(card).toHaveTextContent("c.cr2");
    expect(card).toHaveTextContent("976.6 KiB");
    expect(thumbCalls.filter((url) => url.includes("c.cr2"))).toHaveLength(0);
  });
});

// --- Video Assets (issue #19) --------------------------------------------
// A mixed-media Source Folder: the Video sorts by the same Decisions as
// the Photos. Oldest first — the clip predates both photos.
const MIXED_XML = multistatus("/Photos", [
  { path: "/Photos/b.jpg", lastModified: "Wed, 02 Jan 2026 10:00:00 GMT", etag: '"b"', size: 2048 },
  { path: "/Photos/a.jpg", lastModified: "Fri, 01 Jan 2026 10:00:00 GMT", etag: '"a"', size: 1024 },
  {
    path: "/Photos/clip.mp4",
    lastModified: "Thu, 01 Jan 2026 09:00:00 GMT",
    etag: '"clip"',
    size: 40 * 1024 * 1024,
  },
]);

const posterResponse = () => ({
  ok: true,
  status: 200,
  blob: async () => new Blob(["poster"], { type: "image/jpeg" }),
});

function mixedFixtures({ posters } = {}) {
  const fixtures = fixtureFetch({
    folders: { "/Photos": MIXED_XML, "/": ROOT_XML },
    thumbs: { "/Photos/a.jpg": webpResponse },
    posters,
  });
  return fixtures;
}

describe("SortScreen Video Assets", () => {
  it("queues Videos alongside Photos, oldest first", async () => {
    const { fetchImpl } = mixedFixtures({ posters: { "/Photos/clip.mp4": posterResponse } });
    renderSort({}, { fetchImpl });

    const card = await screen.findByRole("region", { name: /asset clip\.mp4/i });
    expect(card).toHaveTextContent("clip.mp4");
    expect(card).toHaveTextContent("40.0 MiB");
    expect(screen.getByText(/1 of 3/)).toBeInTheDocument();
  });

  it("renders a native <video controls> streaming through the proxy, with the Poster Frame", async () => {
    const { fetchImpl } = mixedFixtures({ posters: { "/Photos/clip.mp4": posterResponse } });
    const { container } = renderSort({}, { fetchImpl });

    await screen.findByRole("region", { name: /asset clip\.mp4/i });
    const video = container.querySelector("video");
    expect(video).not.toBeNull();
    expect(video).toHaveAttribute("controls");
    expect(video.getAttribute("src")).toContain("/playback?");
    expect(video.getAttribute("src")).toContain("assetPath=%2FPhotos%2Fclip.mp4");
    // Credentials travel per request (the connection is the dev fixture's).
    expect(video.getAttribute("src")).toContain("auth=");
  });

  it("fetches /poster with credentials for the Video's Poster Frame", async () => {
    const { fetchImpl, posterCalls } = mixedFixtures({ posters: { "/Photos/clip.mp4": posterResponse } });
    renderSort({}, { fetchImpl });

    await waitFor(() => expect(posterCalls).toHaveLength(1));
    expect(posterCalls[0]).toContain("assetPath=%2FPhotos%2Fclip.mp4");
    expect(posterCalls[0]).toContain("etag=%22clip%22");
  });

  it("a Video without a Poster Frame is still fully sortable: no-preview card plus playback", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = mixedFixtures({ posters: {} }); // every /poster misses
    const rendered = renderSort({}, { fetchImpl });
    const onDecide = rendered.onDecide;

    const card = await screen.findByRole("region", { name: /asset clip\.mp4/i });
    expect(await within(card).findByText(/no preview available/i)).toBeInTheDocument();
    expect(rendered.container.querySelector("video")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Skip" }));
    expect(onDecide).toHaveBeenCalledWith("/Photos/clip.mp4", { type: "skip" });
    // The queue advances to the oldest Photo.
    expect(await screen.findByRole("region", { name: /asset a\.jpg/i })).toBeInTheDocument();
  });
});

// --- Metadata Panel (issue #20) --------------------------------------------

const metaResponse = (meta) => ({
  ok: true,
  status: 200,
  json: async () => meta,
});

function metaFixtures({ metas } = {}) {
  return fixtureFetch({
    folders: { "/Photos": MIXED_XML, "/": ROOT_XML },
    thumbs: { "/Photos/a.jpg": webpResponse },
    posters: { "/Photos/clip.mp4": posterResponse },
    metas,
  });
}

describe("SortScreen Metadata Panel", () => {
  it("is hidden by default and never fetches /meta until toggled open", async () => {
    const { fetchImpl, metaCalls } = metaFixtures({
      metas: { "/Photos/clip.mp4": metaResponse({ kind: "video", duration: 754 }) },
    });
    renderSort({}, { fetchImpl });

    await screen.findByRole("region", { name: /asset clip\.mp4/i });
    expect(screen.queryByRole("region", { name: /metadata panel/i })).not.toBeInTheDocument();
    expect(metaCalls).toHaveLength(0); // on demand: nothing loads unprompted
  });

  it("toggles open with the recorded facts and closed again", async () => {
    const user = userEvent.setup();
    const { fetchImpl, metaCalls } = metaFixtures({
      metas: {
        "/Photos/clip.mp4": metaResponse({
          kind: "video",
          duration: 754,
          width: 1920,
          height: 1080,
        }),
      },
    });
    renderSort({}, { fetchImpl });

    await screen.findByRole("region", { name: /asset clip\.mp4/i });
    await user.click(screen.getByRole("button", { name: /^metadata$/i }));

    const panel = await screen.findByRole("region", { name: /metadata panel/i });
    await waitFor(() => expect(panel).toHaveTextContent(/12:34/i));
    expect(panel).toHaveTextContent(/1920 × 1080/i);
    expect(metaCalls).toHaveLength(1);
    expect(metaCalls[0]).toContain("assetPath=%2FPhotos%2Fclip.mp4");
    expect(metaCalls[0]).toContain("etag=%22clip%22");

    await user.click(screen.getByRole("button", { name: /^metadata$/i }));
    expect(screen.queryByRole("region", { name: /metadata panel/i })).not.toBeInTheDocument();
  });

  it("follows the queue while open — the next Asset's facts load without retoggling", async () => {
    const user = userEvent.setup();
    const { fetchImpl, metaCalls } = metaFixtures({
      metas: {
        "/Photos/clip.mp4": metaResponse({ kind: "video", duration: 754 }),
        "/Photos/a.jpg": metaResponse({
          kind: "photo",
          dateTaken: "2026-01-01T10:00:00.000Z",
          gps: { latitude: 48.505, longitude: 2.21 },
        }),
      },
    });
    renderSort({}, { fetchImpl });

    await screen.findByRole("region", { name: /asset clip\.mp4/i });
    await user.click(screen.getByRole("button", { name: /^metadata$/i }));
    await screen.findByRole("region", { name: /metadata panel/i });

    await user.click(screen.getByRole("button", { name: "Skip" }));
    const panel = await screen.findByRole("region", { name: /metadata panel/i });
    await waitFor(() => expect(panel).toHaveTextContent(/recorded capture date/i));
    expect(panel).toHaveTextContent(/48\.50500, 2\.21000/i);
    expect(panel).not.toHaveTextContent(/12:34/); // the Video's facts are gone
    expect(metaCalls).toHaveLength(2);
  });

  it("leaves the queue order alone — no indexing pass, sorting starts at once", async () => {
    const { fetchImpl, davCalls, metaCalls } = metaFixtures({
      metas: { "/Photos/clip.mp4": metaResponse({ kind: "video" }) },
    });
    renderSort({}, { fetchImpl });

    // The only WebDAV call is the Source Folder listing; /meta is never
    // prefetched for the whole queue.
    await screen.findByRole("region", { name: /asset clip\.mp4/i });
    expect(davCalls).toEqual(["/dav/Photos"]);
    expect(metaCalls).toHaveLength(0);
    expect(screen.getByText(/1 of 3/)).toBeInTheDocument(); // clip.mp4 oldest first
  });

  it("names dropped Decisions with the Asset vocabulary, singular and plural", async () => {
    const { fetchImpl } = standardFixtures();

    const singular = renderSort({ droppedCount: 1 }, { fetchImpl });
    await screen.findByRole("region", { name: /asset a\.jpg/i });
    expect(screen.getByRole("status")).toHaveTextContent(
      /1 saved Decision was dropped — that Asset is no longer in the Source Folder\./,
    );
    singular.unmount();

    renderSort({ droppedCount: 3 }, { fetchImpl });
    await screen.findByRole("region", { name: /asset a\.jpg/i });
    expect(screen.getByRole("status")).toHaveTextContent(
      /3 saved Decisions were dropped — those Assets are no longer in the Source Folder\./,
    );
  });

  it("serves the reopened Asset's facts when a row is reopened from the Review List (issue #20)", async () => {
    const user = userEvent.setup();
    // b.jpg already decided and reopened from the Review List: the screen
    // opens positioned on it (focusPath) even though the queue's next
    // undecided Asset would be a.jpg.
    const { fetchImpl, metaCalls } = metaFixtures({
      metas: {
        "/Photos/a.jpg": metaResponse({
          kind: "photo",
          dateTaken: "2026-01-05T10:00:00.000Z",
        }),
        "/Photos/b.jpg": metaResponse({
          kind: "photo",
          dateTaken: "2026-01-02T10:00:00.000Z",
          gps: { latitude: 48.505, longitude: 2.21 },
        }),
      },
    });
    renderSort(
      {
        initialDecisions: { "/Photos/b.jpg": { type: "skip", decidedAt: "…" } },
        focusPath: "/Photos/b.jpg",
      },
      { fetchImpl },
    );

    // The reopened Asset is the one on screen, not the queue head.
    expect(await screen.findByRole("region", { name: /asset b\.jpg/i })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^metadata$/i }));

    const panel = await screen.findByRole("region", { name: /metadata panel/i });
    // b.jpg's facts (coordinates), never a.jpg's (which has none).
    await waitFor(() => expect(panel).toHaveTextContent(/48\.50500, 2\.21000/i));
    // The panel asked /meta for the reopened Asset — b.jpg, not a.jpg.
    expect(metaCalls).toHaveLength(1);
    expect(metaCalls[0]).toContain("assetPath=%2FPhotos%2Fb.jpg");
  });

  it("degrades to the file date alone when /meta finds nothing", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = metaFixtures({ metas: {} }); // every /meta misses → 502
    renderSort({}, { fetchImpl });

    await screen.findByRole("region", { name: /asset clip\.mp4/i });
    await user.click(screen.getByRole("button", { name: /^metadata$/i }));

    const panel = await screen.findByRole("region", { name: /metadata panel/i });
    await waitFor(() => expect(panel).toHaveTextContent(/file date/i));
    expect(panel).toHaveTextContent(/no recorded metadata/i);
    expect(panel).not.toHaveTextContent(/duration/i);
  });
});
