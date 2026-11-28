// FolderPicker behavior tests (issue #4). Network is mocked at the
// client's `fetchImpl` seam with fixture multistatus XML, so the real
// WebDAVClient parsing runs underneath the component.

import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, within, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WebDAVClient } from "../lib/webdav.js";
import FolderPicker from "./FolderPicker.jsx";

const SERVER = "https://dav.example.com/remote.php/dav/files/alice/";

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
});

// Fixture multistatus builder — one <response> per entry, namespaced.
function multistatus(requestPath, entries) {
  const self = href(requestPath);
  const responses = [`<D:response><D:href>${self}</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`];
  for (const entry of entries) {
    responses.push(
      `<D:response><D:href>${href(entry.path)}</D:href><D:propstat><D:prop>` +
        (entry.isFolder ? "<D:resourcetype><D:collection/></D:resourcetype>" : "<D:resourcetype/>") +
        `</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`,
    );
  }
  return `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${responses.join("")}</D:multistatus>`;
}

function href(path) {
  const encoded = path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return path === "/" ? "/" : `${encoded}/`;
}

function xmlResponse(xml, status = 207) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => xml,
  };
}

const ROOT = multistatus("/", [
  { path: "/Archive", isFolder: true },
  { path: "/Photos", isFolder: true },
  { path: "/notes.txt", isFolder: false },
]);

const ARCHIVE = multistatus("/Archive", [
  { path: "/Archive/Family", isFolder: true },
  { path: "/Archive/2024-01-01.jpg", isFolder: false },
]);

// Routes PROPFINDs by requested path; records every call.
function fixtureFetch(folders, { failPaths = { includes: () => false } } = {}) {
  const calls = [];
  const fetchImpl = vi.fn(async (url) => {
    calls.push(url);
    const path = decodeURIComponent(url.replace(/^\/dav/, "")) || "/";
    if (failPaths.includes(path)) return xmlResponse("nope", 500);    const xml = folders[path];
    if (xml === undefined) throw new Error(`no fixture for ${path}`);
    return xmlResponse(xml);
  });
  return { fetchImpl, calls };
}

function clientWith(fetchImpl) {
  return new WebDAVClient({ serverUrl: SERVER, username: "alice", password: "secret", fetchImpl });
}

describe("FolderPicker browsing", () => {
  it("lazy-loads the root level on mount and lists folders, not files", async () => {
    const { fetchImpl } = fixtureFetch({ "/": ROOT });

    render(
      <FolderPicker client={clientWith(fetchImpl)} onSelect={() => {}} onCancel={() => {}} />,
    );

    expect(await screen.findByRole("button", { name: "Archive" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Photos" })).toBeInTheDocument();
    expect(screen.queryByText("notes.txt")).not.toBeInTheDocument();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("expands a folder lazily on first click and collapses it on the next", async () => {
    const user = userEvent.setup();
    const { fetchImpl, calls } = fixtureFetch({ "/": ROOT, "/Archive": ARCHIVE });

    render(
      <FolderPicker client={clientWith(fetchImpl)} onSelect={() => {}} onCancel={() => {}} />,
    );
    expect(calls).toEqual(["/dav/"]);

    await user.click(await screen.findByRole("button", { name: "Archive" }));

    // One level at a time: /Archive's children arrive only now.
    expect(calls).toEqual(["/dav/", "/dav/Archive"]);
    expect(await screen.findByRole("button", { name: "Family" })).toBeInTheDocument();
    expect(screen.queryByText("2024-01-01.jpg")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Archive" }));

    expect(screen.queryByRole("button", { name: "Family" })).not.toBeInTheDocument();
    expect(calls).toEqual(["/dav/", "/dav/Archive"]);
  });

  it("shows an error with retry when a level fails to load", async () => {
    const user = userEvent.setup();
    let broken = true;
    const { fetchImpl, calls } = fixtureFetch(
      { "/": ROOT, "/Archive": ARCHIVE },
      {
        failPaths: {
          includes: (path) => broken && path === "/Archive",
        },
      },
    );

    render(
      <FolderPicker client={clientWith(fetchImpl)} onSelect={() => {}} onCancel={() => {}} />,
    );

    await user.click(await screen.findByRole("button", { name: "Archive" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load");
    expect(screen.queryByRole("button", { name: "Family" })).not.toBeInTheDocument();

    broken = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("button", { name: "Family" })).toBeInTheDocument();
    expect(calls.filter((url) => url === "/dav/Archive")).toHaveLength(2);
  });

  it("shows an error with retry when the root itself fails to load", async () => {
    const user = userEvent.setup();
    let broken = true;
    const { fetchImpl } = fixtureFetch({ "/": ROOT }, { failPaths: { includes: () => broken } });

    render(
      <FolderPicker client={clientWith(fetchImpl)} onSelect={() => {}} onCancel={() => {}} />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load");

    broken = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("button", { name: "Archive" })).toBeInTheDocument();
  });
});

describe("FolderPicker selection", () => {
  it("choosing from the tree emits the destination and does not record recents", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = fixtureFetch({ "/": ROOT });
    const onSelect = vi.fn();

    render(
      <FolderPicker client={clientWith(fetchImpl)} recent={[]} onSelect={onSelect} onCancel={() => {}} />,
    );

    await user.click(await screen.findByRole("button", { name: "Choose Archive" }));

    expect(onSelect).toHaveBeenCalledWith({ path: "/Archive", name: "Archive" });
    // Only executed Batches refresh Recent Folders — the picker never writes.
    expect(localStorage.length).toBe(0);
  });

  it("lists recent folders and choosing one emits it without browsing", async () => {
    const user = userEvent.setup();
    const { fetchImpl, calls } = fixtureFetch({ "/": ROOT });
    const onSelect = vi.fn();
    const recent = [
      { path: "/Archive/Family", name: "Family", usedAt: "2026-11-01T10:00:00.000Z" },
    ];

    render(
      <FolderPicker
        client={clientWith(fetchImpl)}
        recent={recent}
        onSelect={onSelect}
        onCancel={() => {}}
      />
    );

    const recents = await screen.findByRole("region", { name: "Recent folders" });
    expect(screen.getByRole("button", { name: "Family" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose Family" })).not.toBeInTheDocument();

    await user.click(within(recents).getByRole("button", { name: "Family" }));

    expect(onSelect).toHaveBeenCalledWith({ path: "/Archive/Family", name: "Family" });
    // Browsing still lazy-loads the root, but the recents click adds nothing.
    expect(calls).toEqual(["/dav/"]);
    expect(localStorage.length).toBe(0);
  });

  it("canceling emits onCancel without a selection", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = fixtureFetch({ "/": ROOT });
    const onSelect = vi.fn();
    const onCancel = vi.fn();

    render(
      <FolderPicker client={clientWith(fetchImpl)} onSelect={onSelect} onCancel={onCancel} />,
    );

    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });
});

