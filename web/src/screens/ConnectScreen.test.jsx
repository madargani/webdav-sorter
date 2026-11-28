import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createSortie, saveSortie, recordDecision, CONNECTION_KEY } from "../lib/sortie-store.js";
import { DEFAULT_THEME, THEMES, THEME_KEY } from "../lib/theme.js";
import { WebDAVClient } from "../lib/webdav.js";
import ConnectScreen from "../screens/ConnectScreen.jsx";

const SERVER = "http://dav.test/";

// ---- fixture XML -----------------------------------------------------------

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

function textResponse(xml, { ok = true, status = 207 } = {}) {
  return { ok, status, text: async () => xml };
}

// A fetchImpl that serves a tiny tree:
//   /            → Photos/, docs/
//   /Photos      → a.jpg, b.jpg, nested/
function makeFetch({ rootStatus } = {}) {
  return vi.fn(async (url) => {
    if (url === "/dav/" || url === "/dav") {
      if (rootStatus) return textResponse("", { ok: false, status: rootStatus });
      return textResponse(
        multistatusXml(
          [
            { path: "/Photos", isFolder: true },
            { path: "/docs", isFolder: true },
          ],
          "/",
        ),
      );
    }
    if (url === "/dav/Photos") {
      return textResponse(
        multistatusXml(
          [
            { path: "/Photos/a.jpg", isFolder: false },
            { path: "/Photos/b.jpg", isFolder: false },
            { path: "/Photos/nested", isFolder: true },
          ],
          "/Photos",
        ),
      );
    }
    return textResponse("", { ok: false, status: 404 });
  });
}

async function fillForm(user, { url = SERVER, username = "alice", password = "secret" } = {}) {
  if (url !== null) await user.type(screen.getByLabelText(/server url/i), url);
  if (username !== null) await user.type(screen.getByLabelText(/username/i), username);
  if (password !== null) await user.type(screen.getByLabelText(/password/i), password);
}

// Reach the folder browser with a working connection.
async function openBrowser(user, fetchImpl) {
  render(<ConnectScreen clientFactory={(opts) => clientWith(opts, fetchImpl)} />);
  await fillForm(user);
  await user.click(screen.getByRole("button", { name: /browse/i }));
  await screen.findByRole("heading", { name: /^\/$/ });
}

function clientWith(opts, fetchImpl) {
  // Build a real WebDAVClient against the mock fetch seam.
  return new WebDAVClient({ ...opts, fetchImpl });
}

// ---- tests -----------------------------------------------------------------

describe("ConnectScreen", () => {
  it("prefills URL and username from the remembered connection", () => {
    localStorage.setItem(
      CONNECTION_KEY,
      JSON.stringify({ baseUrl: "http:// remembered.test/", username: "bob" }),
    );
    render(<ConnectScreen />);
    expect(screen.getByLabelText(/server url/i)).toHaveValue("http:// remembered.test/");
    expect(screen.getByLabelText(/username/i)).toHaveValue("bob");
    // Password is never remembered.
    expect(screen.getByLabelText(/password/i)).toHaveValue("");
  });

  it("shows a clear error for an invalid server URL", async () => {
    const user = userEvent.setup();
    render(<ConnectScreen />);
    await fillForm(user, { url: "not a url" });
    await user.click(screen.getByRole("button", { name: /browse/i }));
    expect(await screen.findByText(/valid server url/i)).toBeInTheDocument();
  });

  it("requires credentials before browsing", async () => {
    const user = userEvent.setup();
    render(<ConnectScreen />);
    await fillForm(user, { username: null, password: null });
    await user.click(screen.getByRole("button", { name: /browse/i }));
    expect(await screen.findByText(/username and password/i)).toBeInTheDocument();
  });

  it("shows the auth error from the server on a 401", async () => {
    const user = userEvent.setup();
    render(
      <ConnectScreen clientFactory={(opts) => clientWith(opts, makeFetch({ rootStatus: 401 }))} />,
    );
    await fillForm(user);
    await user.click(screen.getByRole("button", { name: /browse/i }));
    expect(await screen.findByText(/401/i)).toBeInTheDocument();
  });

  it("browses the live tree and drills into folders", async () => {
    const user = userEvent.setup();
    await openBrowser(user, makeFetch());

    await user.click(screen.getByRole("button", { name: "Photos" }));
    expect(await screen.findByRole("heading", { name: /^\/Photos$/ })).toBeInTheDocument();
    // Subfolders of /Photos are listed for further drilling.
    expect(screen.getByRole("button", { name: "nested" })).toBeInTheDocument();
  });

  it("selects the browsed folder as the Source Folder and enables Start", async () => {
    const user = userEvent.setup();
    await openBrowser(user, makeFetch());

    const start = screen.getByRole("button", { name: /start sorting/i });
    expect(start).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Use this folder" }));
    expect(screen.getByText(/source folder: \//i)).toBeInTheDocument();
    expect(start).toBeEnabled();
  });

  describe("theme selector (ticket #14)", () => {
    it("offers the three shipped themes", () => {
      render(<ConnectScreen />);
      const selector = screen.getByRole("combobox", { name: /theme/i });
      for (const theme of THEMES) {
        expect(screen.getByRole("option", { name: theme.label })).toBeInTheDocument();
      }
      expect(selector).toBeInTheDocument();
    });

    it("selecting a theme applies it to the document root and persists it", async () => {
      const user = userEvent.setup();
      render(<ConnectScreen />);
      await user.selectOptions(screen.getByRole("combobox", { name: /theme/i }), "amber-dark");
      expect(document.documentElement.getAttribute("data-theme")).toBe("amber-dark");
      expect(JSON.parse(localStorage.getItem(THEME_KEY))).toBe("amber-dark");
    });

    it("shows the stored theme as the selected choice on render", () => {
      localStorage.setItem(THEME_KEY, JSON.stringify("paper-light"));
      render(<ConnectScreen />);
      expect(screen.getByRole("combobox", { name: /theme/i })).toHaveValue("paper-light");
      // A launch with a stored choice still lands on the stored theme.
      expect(document.documentElement.getAttribute("data-theme")).toBe("paper-light");

      localStorage.removeItem(THEME_KEY);
    });
  });

  describe("starting a Sortie", () => {
    async function startFromRoot(user, fetchImpl) {
      const onStart = vi.fn();
      render(
        <ConnectScreen
          clientFactory={(opts) => clientWith(opts, fetchImpl)}
          onStart={onStart}
        />,
      );
      await fillForm(user);
      await user.click(screen.getByRole("button", { name: /browse/i }));
      await screen.findByRole("heading", { name: /^\/$/ });
      await user.click(screen.getByRole("button", { name: "Use this folder" }));
      await user.click(screen.getByRole("button", { name: /start sorting/i }));
      return onStart;
    }

    it("starts a fresh Sortie with no decisions and remembers URL + username only", async () => {
      const user = userEvent.setup();
      const onStart = await startFromRoot(user, makeFetch());
      await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));

      const payload = onStart.mock.calls[0][0];
      expect(payload.sourceFolder).toEqual({ path: "/", name: "/" });
      expect(payload.serverUrl).toBe(SERVER);
      expect(payload.username).toBe("alice");
      expect(payload.password).toBe("secret");
      expect(payload.decisions).toEqual({});
      expect(payload.droppedCount).toBe(0);
      expect(payload.client).toBeInstanceOf(WebDAVClient);

      const remembered = JSON.parse(localStorage.getItem(CONNECTION_KEY));
      expect(remembered).toEqual({ baseUrl: SERVER, username: "alice" });
      expect(localStorage.getItem(CONNECTION_KEY)).not.toContain("secret");
    });

    it("resumes stored decisions and shows the dropped count explicitly", async () => {
      const user = userEvent.setup();
      // Stored Sortie for SERVER + "/" with one decision for a file still
      // present (/Photos... wait — root listing has no files). Use the
      // /Photos folder as Source Folder instead.
      const onStart = vi.fn();
      let sortie = createSortie({
        baseUrl: SERVER,
        username: "alice",
        sourceFolder: { path: "/Photos", name: "Photos" },
      });
      sortie = recordDecision(sortie, "/Photos/a.jpg", { type: "skip" });
      sortie = recordDecision(sortie, "/Photos/vanished.jpg", {
        type: "move",
        destination: { path: "/Archive", name: "Archive" },
      });

      render(
        <ConnectScreen
          clientFactory={(opts) => clientWith(opts, makeFetch())}
          onStart={onStart}
        />,
      );
      await fillForm(user);
      await user.click(screen.getByRole("button", { name: /browse/i }));
      await screen.findByRole("heading", { name: /^\/$/ });
      await user.click(screen.getByRole("button", { name: "Photos" }));
      await screen.findByRole("heading", { name: /^\/Photos$/ });
      await user.click(screen.getByRole("button", { name: "Use this folder" }));
      await user.click(screen.getByRole("button", { name: /start sorting/i }));

      // One decision kept (a.jpg is listed), one dropped (vanished.jpg).
      expect(await screen.findByText(/1 saved Decision was dropped/i)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Continue" }));
      await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
      const payload = onStart.mock.calls[0][0];
      expect(payload.sourceFolder.path).toBe("/Photos");
      expect(Object.keys(payload.decisions)).toEqual(["/Photos/a.jpg"]);
      expect(payload.droppedCount).toBe(1);
      // The resume keeps the stored Sortie's metadata (createdAt), not a
      // rebuilt record.
      expect(payload.sortie.createdAt).toBe(sortie.createdAt);
      // The dropped Decision is gone from storage too, not just memory.
      const stored = JSON.parse(
        localStorage.getItem(`webdav-sorter:sortie:v1:${SERVER}|/Photos`),
      );
      expect(Object.keys(stored.decisions)).toEqual(["/Photos/a.jpg"]);
    });

    it("starts with a client built from the currently typed credentials, not the browse-time ones", async () => {
      const user = userEvent.setup();
      // Map each factory-built client back to the options it was built
      // with, so the payload's client is inspectable.
      const builtFrom = new Map();
      const onStart = vi.fn();
      const fetchImpl = makeFetch();
      const factory = (opts) => {
        const client = clientWith(opts, fetchImpl);
        builtFrom.set(client, opts);
        return client;
      };
      render(<ConnectScreen clientFactory={factory} onStart={onStart} />);
      await fillForm(user, { password: "secret" });
      await user.click(screen.getByRole("button", { name: /browse/i }));
      await screen.findByRole("heading", { name: /^\/$/ });
      await user.click(screen.getByRole("button", { name: "Use this folder" }));

      // Credentials edited after browsing: the Sortie must start with a
      // client built from what is typed NOW (App connects with those too).
      await user.clear(screen.getByLabelText(/password/i));
      await user.type(screen.getByLabelText(/password/i), "newpass");
      await user.click(screen.getByRole("button", { name: /start sorting/i }));

      await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
      const payload = onStart.mock.calls[0][0];
      expect(builtFrom.get(payload.client).password).toBe("newpass");
    });

    it("shows an error instead of silently clearing when the Source Folder is gone", async () => {
      const user = userEvent.setup();
      let sortie = createSortie({
        baseUrl: SERVER,
        username: "alice",
        sourceFolder: { path: "/Photos", name: "Photos" },
      });
      sortie = recordDecision(sortie, "/Photos/a.jpg", { type: "skip" });

      // Browse serves /Photos once; the resume relist then 404s.
      let photosServed = false;
      const browseServingPhotos = vi.fn(async (url) => {
        if (url === "/dav/" || url === "/dav") {
          return textResponse(
            multistatusXml([{ path: "/Photos", isFolder: true }], "/"),
          );
        }
        if (url === "/dav/Photos" && !photosServed) {
          photosServed = true;
          return textResponse(multistatusXml([], "/Photos"));
        }
        return textResponse("", { ok: false, status: 404 });
      });
      const onStart = vi.fn();
      render(
        <ConnectScreen
          clientFactory={(opts) => clientWith(opts, browseServingPhotos)}
          onStart={onStart}
        />,
      );
      await fillForm(user);
      await user.click(screen.getByRole("button", { name: /browse/i }));
      await screen.findByRole("heading", { name: /^\/$/ });
      await user.click(screen.getByRole("button", { name: "Photos" }));
      await screen.findByRole("heading", { name: /^\/Photos$/ });
      await user.click(screen.getByRole("button", { name: "Use this folder" }));
      await user.click(screen.getByRole("button", { name: /start sorting/i }));

      expect(await screen.findByText(/\/Photos.*not found/i)).toBeInTheDocument();
      expect(onStart).not.toHaveBeenCalled();
      // The stored Sortie is still there — not silently cleared.
      expect(localStorage.getItem(sortieKeyOf(SERVER, "/Photos"))).not.toBeNull();
    });
  });
});

function sortieKeyOf(baseUrl, path) {
  return `webdav-sorter:sortie:v1:${baseUrl}|${path}`;
}
