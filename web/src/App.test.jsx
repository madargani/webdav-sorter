import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App.jsx";
import { WebDAVClient } from "./lib/webdav.js";

function multistatusXml(entries, selfPath) {
  const responses = [
    `<D:response><D:href>${selfPath}</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`,
    ...entries.map(
      (e) =>
        `<D:response><D:href>${e.path}</D:href><D:propstat><D:prop><D:resourcetype>${
          e.isFolder ? "<D:collection/>" : ""
        }</D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`,
    ),
  ].join("");
  return `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${responses}</D:multistatus>`;
}

const fetchImpl = vi.fn(async (url) => {
  if (url === "/dav/" || url === "/dav") {
    return {
      ok: true,
      status: 207,
      text: async () =>
        multistatusXml([{ path: "/Photos", isFolder: true }], "/"),
    };
  }
  return { ok: true, status: 207, text: async () => multistatusXml([], url.slice(4)) };
});

function clientFactory(options) {
  return new WebDAVClient({ ...options, fetchImpl });
}

describe("App", () => {
  it("starts on the Connect screen", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "Connect" })).toBeInTheDocument();
    expect(screen.getByLabelText(/server url/i)).toBeInTheDocument();
  });

  it("moves to the Sort screen once a Sortie starts", async () => {
    const user = userEvent.setup();
    render(<App clientFactory={clientFactory} />);

    await user.type(screen.getByLabelText(/server url/i), "http://dav.test/");
    await user.type(screen.getByLabelText(/username/i), "alice");
    await user.type(screen.getByLabelText(/password/i), "secret");
    await user.click(screen.getByRole("button", { name: /browse/i }));
    await screen.findByRole("dialog", { name: /choose the source folder/i });
    await user.click(screen.getByRole("button", { name: "Set Source Folder" }));
    await user.click(screen.getByRole("button", { name: /start sorting/i }));

    await screen.findByRole("heading", { name: "Sorting /" });
    expect(screen.getByText(/no photos to sort/i)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Connect" })).not.toBeInTheDocument();
  });
});

// --- Review round trip (issue #5) -----------------------------------------
//
// One listing serves every consumer: the Source Folder "/" and the
// DirectoryPicker. Thumbnails are stubbed at
// the global fetch the real loader falls back to (every /thumb miss →
// no-preview card), so the loader's own contract is untouched.

const PHOTOS_ROOT_XML = `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">
<D:response><D:href>/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
<D:response><D:href>/Archive/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
<D:response><D:href>/a.jpg</D:href><D:propstat><D:prop><D:resourcetype/><D:getlastmodified>Fri, 01 Jan 2026 10:00:00 GMT</D:getlastmodified><D:getetag>"a"</D:getetag><D:getcontentlength>1024</D:getcontentlength></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
<D:response><D:href>/b.jpg</D:href><D:propstat><D:prop><D:resourcetype/><D:getlastmodified>Sat, 02 Jan 2026 10:00:00 GMT</D:getlastmodified><D:getetag>"b"</D:getetag><D:getcontentlength>2048</D:getcontentlength></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
</D:multistatus>`;

const reviewFetch = vi.fn(async (url) => {
  if (url === "/dav" || url === "/dav/") {
    return { ok: true, status: 207, text: async () => PHOTOS_ROOT_XML };
  }
  throw new Error(`no fixture for ${url}`);
});

async function startSortieOnRoot(user) {
  render(<App clientFactory={(options) => new WebDAVClient({ ...options, fetchImpl: reviewFetch })} />);
  await user.type(screen.getByLabelText(/server url/i), "http://dav.test/");
  await user.type(screen.getByLabelText(/username/i), "alice");
  await user.type(screen.getByLabelText(/password/i), "secret");
  await user.click(screen.getByRole("button", { name: /browse/i }));
  await screen.findByRole("dialog", { name: /choose the source folder/i });
  await user.click(screen.getByRole("button", { name: "Set Source Folder" }));
  await user.click(screen.getByRole("button", { name: /start sorting/i }));
  await screen.findByRole("heading", { name: "Sorting /" });
}

describe("App review round trip", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reopens a reviewed photo in the sorting screen without deleting its Decision", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 })));
    const user = userEvent.setup();

    await startSortieOnRoot(user);
    await user.click(screen.getByRole("button", { name: "Skip" })); // a.jpg
    await screen.findByRole("region", { name: /photo b\.jpg/i });
    await user.click(screen.getByRole("button", { name: "Skip" })); // b.jpg: implicit Done

    await screen.findByRole("heading", { name: /review decisions/i });
    expect(screen.getByText("a.jpg")).toBeInTheDocument();
    expect(screen.getByText("b.jpg")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reopen a.jpg" }));

    // Positioned on that photo, Decision intact — Done returns to Review
    // with the row still listed as a Skip.
    expect(await screen.findByRole("region", { name: /photo a\.jpg/i })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Done" }));
    await screen.findByRole("heading", { name: /review decisions/i });
    const rowA = screen.getByText("a.jpg").closest("li");
    expect(within(rowA).getByText("Skip")).toBeInTheDocument();
  });

  it("a new Decision made after reopening replaces the old one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 })));
    const user = userEvent.setup();

    await startSortieOnRoot(user);
    await user.click(screen.getByRole("button", { name: "Skip" })); // a.jpg → Skip
    await screen.findByRole("region", { name: /photo b\.jpg/i });
    await user.click(screen.getByRole("button", { name: "Skip" })); // b.jpg: implicit Done
    await screen.findByRole("heading", { name: /review decisions/i });

    await user.click(screen.getByRole("button", { name: "Reopen a.jpg" }));
    await screen.findByRole("region", { name: /photo a\.jpg/i });
    await user.click(screen.getByRole("button", { name: /choose destination folder/i }));
    const pickerDialog = await screen.findByRole("dialog", {
      name: "Choose the Destination Folder",
    });
    await user.click(within(pickerDialog).getByRole("button", { name: "Archive" }));
    await user.click(within(pickerDialog).getByRole("button", { name: "Set Destination Folder" }));

    // Re-deciding the last photo is an implicit Done → back at Review.
    await screen.findByRole("heading", { name: /review decisions/i });
    const rowA = screen.getByText("a.jpg").closest("li");
    expect(within(rowA).getByText(/archive/i)).toBeInTheDocument();
    expect(within(rowA).queryByText("Skip")).not.toBeInTheDocument();
  });
});

// --- Recent Folders refresh on choice ---------------------------------------
//
// Recent Folders are now refreshed by every Destination Folder *choice*
// during sorting (picker or quick-choose), not by the executed Batch.
// These test App's wiring: the choice reaches the store and the
// quick-choose reflects it on the very next photo, mid-Sortie.

describe("App Recent Folders refresh on choice", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("a picker choice joins the quick-choose immediately, on the next photo", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 }))); // thumbs miss
    const user = userEvent.setup();
    await startSortieOnRoot(user);

    // Nothing chosen yet: the empty notice stands in.
    expect(screen.getByText(/no recent destination folders yet/i)).toBeInTheDocument();

    // a.jpg → /Archive via the picker.
    await user.click(screen.getByRole("button", { name: /choose destination folder/i }));
    const pickerDialog = await screen.findByRole("dialog", {
      name: "Choose the Destination Folder",
    });
    await user.click(within(pickerDialog).getByRole("button", { name: "Archive" }));
    await user.click(within(pickerDialog).getByRole("button", { name: "Set Destination Folder" }));

    // b.jpg is up: the quick-choose offers Archive already, same Sortie —
    // no batch executed in between.
    await screen.findByRole("region", { name: /photo b\.jpg/i });
    const quickChoose = screen.getByRole("region", { name: /recent destination folders/i });
    expect(within(quickChoose).getByRole("button", { name: "Archive" })).toBeInTheDocument();
    expect(
      screen.queryByText(/no recent destination folders yet/i),
    ).not.toBeInTheDocument();
  });

  it("a quick-choose click promotes that folder to most-recent on the next photo", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 }))); // thumbs miss
    // Pre-seeded recency: B was used more recently than A.
    localStorage.setItem(
      "webdav-sorter:recent:v1:http://dav.test",
      JSON.stringify([
        { path: "/B", name: "B", usedAt: "2026-01-02T00:00:00.000Z" },
        { path: "/A", name: "A", usedAt: "2026-01-01T00:00:00.000Z" },
      ]),
    );
    const user = userEvent.setup();
    await startSortieOnRoot(user);

    // a.jpg → /A via the quick-choose.
    const quickChoose = screen.getByRole("region", { name: /recent destination folders/i });
    await user.click(within(quickChoose).getByRole("button", { name: "A" }));

    // b.jpg is up: A has been promoted ahead of B.
    await screen.findByRole("region", { name: /photo b\.jpg/i });
    const refreshed = screen.getByRole("region", { name: /recent destination folders/i });
    const names = within(refreshed)
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(names).toEqual(["A", "B"]);
  });

  it("a change of mind leaves every chosen folder promoted — re-deciding keeps both", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 }))); // thumbs miss
    // Pre-seeded recency: only /A, older than anything about to happen.
    localStorage.setItem(
      "webdav-sorter:recent:v1:http://dav.test",
      JSON.stringify([{ path: "/A", name: "A", usedAt: "2026-01-01T00:00:00.000Z" }]),
    );
    const user = userEvent.setup();
    await startSortieOnRoot(user);

    // Decide both photos (implicit Done), then reopen a.jpg twice to
    // change its mind: /Archive via the picker, then /A via the
    // quick-choose.
    await user.click(screen.getByRole("button", { name: "Skip" })); // a.jpg
    await screen.findByRole("region", { name: /photo b\.jpg/i });
    await user.click(screen.getByRole("button", { name: "Skip" })); // b.jpg
    await screen.findByRole("heading", { name: /review decisions/i });

    // Reopen #1: choice 1 — /Archive via the picker.
    await user.click(screen.getByRole("button", { name: "Reopen a.jpg" }));
    await screen.findByRole("region", { name: /photo a\.jpg/i });
    await user.click(screen.getByRole("button", { name: /choose destination folder/i }));
    const pickerDialog = await screen.findByRole("dialog", {
      name: "Choose the Destination Folder",
    });
    await user.click(within(pickerDialog).getByRole("button", { name: "Archive" }));
    await user.click(within(pickerDialog).getByRole("button", { name: "Set Destination Folder" }));
    await screen.findByRole("heading", { name: /review decisions/i });

    // Reopen #2: choice 2 — /A via the quick-choose, replacing /Archive.
    await user.click(screen.getByRole("button", { name: "Reopen a.jpg" }));
    await screen.findByRole("region", { name: /photo a\.jpg/i });
    await user.click(screen.getByRole("button", { name: "A" }));
    await screen.findByRole("heading", { name: /review decisions/i });

    // Both choices survived: /A most recent, /Archive still promoted —
    // the replaced choice is not rolled back.
    const recent = JSON.parse(
      localStorage.getItem("webdav-sorter:recent:v1:http://dav.test"),
    );
    expect(recent.map((entry) => entry.path)).toEqual(["/A", "/Archive"]);
  });
});

// --- Execute Batch round trip (issue #6) ------------------------------------
//
// Full machine pass: connect → sort → review → execute → complete. The
// Batch runner is the real runBatch at its default client-move seam, so
// this verifies App's wiring — Decisions reach the Batch, results reach
// the Complete transition — not Batch logic (covered in batch.test.js).

const executeFetch = vi.fn(async (url, { method } = {}) => {
  if (method === "MOVE") {
    return { ok: true, status: 201, text: async () => "" };
  }
  if (url === "/dav" || url === "/dav/") {
    return { ok: true, status: 207, text: async () => PHOTOS_ROOT_XML };
  }
  throw new Error(`no fixture for ${url}`);
});

describe("App execute round trip", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("executes the Batch after Confirm, reports it on Complete, and returns home", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 }))); // thumbs miss
    const user = userEvent.setup();

    render(
      <App clientFactory={(options) => new WebDAVClient({ ...options, fetchImpl: executeFetch })} />,
    );
    await user.type(screen.getByLabelText(/server url/i), "http://dav.test/");
    await user.type(screen.getByLabelText(/username/i), "alice");
    await user.type(screen.getByLabelText(/password/i), "secret");
    await user.click(screen.getByRole("button", { name: /browse/i }));
    await screen.findByRole("dialog", { name: /choose the source folder/i });
    await user.click(screen.getByRole("button", { name: "Set Source Folder" }));
    await user.click(screen.getByRole("button", { name: /start sorting/i }));
    await screen.findByRole("heading", { name: "Sorting /" });

    // a.jpg → Archive, b.jpg → Skip (implicit Done → Review).
    await user.click(screen.getByRole("button", { name: /choose destination folder/i }));
    const pickerDialog = await screen.findByRole("dialog", {
      name: "Choose the Destination Folder",
    });
    await user.click(within(pickerDialog).getByRole("button", { name: "Archive" }));
    await user.click(within(pickerDialog).getByRole("button", { name: "Set Destination Folder" }));
    await screen.findByRole("region", { name: /photo b\.jpg/i });
    await user.click(screen.getByRole("button", { name: "Skip" }));
    await screen.findByRole("heading", { name: /review decisions/i });

    await user.click(screen.getByRole("button", { name: /confirm & execute/i }));

    // One Move queued: it runs through the client's move (Overwrite: F)
    // and the machine advances to the Complete screen, which settles the
    // Sortie (no Failures) and reports the success.
    await screen.findByRole("heading", { name: /sortie complete/i });
    expect(screen.getByText(/moved 1/i)).toBeInTheDocument();
    const move = executeFetch.mock.calls.find(([, options]) => options?.method === "MOVE");
    expect(move).toBeTruthy();
    expect(move[0]).toBe("/dav/a.jpg");
    expect(move[1].headers.Overwrite).toBe("F");
    expect(move[1].headers.Destination).toBe("http://dav.test/Archive/a.jpg");
    // Settled: the stored Sortie is gone and Archive is now recent.
    expect(Object.keys(localStorage).filter((k) => k.startsWith("webdav-sorter:sortie:"))).toEqual([]);
    const recent = JSON.parse(
      localStorage.getItem("webdav-sorter:recent:v1:http://dav.test"),
    );
    expect(recent.map((entry) => entry.path)).toEqual(["/Archive"]);

    // Return to home: connect screen, fresh state for the next Sortie.
    await user.click(screen.getByRole("button", { name: /return to home/i }));
    await screen.findByRole("heading", { name: "Connect" });
    expect(screen.queryByRole("heading", { name: /sortie complete/i })).not.toBeInTheDocument();
  });
});
