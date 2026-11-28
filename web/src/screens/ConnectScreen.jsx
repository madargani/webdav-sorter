// Connect screen (see ../GLOSSARY.md): enter the server and credentials,
// pick the Source Folder by browsing the live tree via PROPFIND, and start
// a Sortie. The password lives in memory only; the server URL and username
// may be remembered in localStorage. If a Sortie is already stored for
// this server + Source Folder, its Decisions are resumed — after
// re-listing the folder, any stored Decisions whose files are gone are
// dropped and the dropped count is shown explicitly, never silently.

import { useEffect, useState } from "react";
import { WebDAVClient } from "../lib/webdav.js";
import { CONNECTION_KEY, createSortie, loadSortie, reconcileDecisions, saveSortie } from "../lib/sortie-store.js";
import { readJson, writeJson } from "../lib/storage.js";
import { applyTheme, getStoredTheme, setTheme, THEMES } from "../lib/theme.js";

const DEFAULT_CLIENT_FACTORY = (options) => new WebDAVClient(options);

/**
 * @param {Object} props
 * @param {(sortieStart: {
 *   serverUrl: string, username: string, password: string,
 *   client: WebDAVClient, sortie: Object, sourceFolder: {path: string, name: string},
 *   decisions: Object, droppedCount: number,
 * }) => void} props.onStart Called when the user starts the Sortie.
 * @param {(options: {serverUrl: string, username: string, password: string})
 *   => WebDAVClient} [props.clientFactory] Injectable for tests.
 */
export default function ConnectScreen({ onStart, clientFactory = DEFAULT_CLIENT_FACTORY }) {
  const remembered = readJson(CONNECTION_KEY);
  const [serverUrl, setServerUrl] = useState(remembered?.baseUrl ?? "");
  const [username, setUsername] = useState(remembered?.username ?? "");
  const [password, setPassword] = useState("");
  const [sourceFolder, setSourceFolder] = useState(null);
  const [client, setClient] = useState(null);
  const [browseError, setBrowseError] = useState(null);
  const [browsing, setBrowsing] = useState(null); // {path, folders} | null
  const [resume, setResume] = useState(null); // {decisions, droppedCount} | null
  const [startError, setStartError] = useState(null);
  // Theme selector (ticket #14): the current choice, applied on render
  // and updated immediately when the user picks another shipped theme.
  const [theme, setThemeState] = useState(getStoredTheme);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  function chooseTheme(name) {
    setTheme(name);
    setThemeState(name);
  }

  async function browse() {
    setStartError(null);
    setResume(null);
    if (!validUrl(serverUrl)) return setBrowseError("Enter a valid server URL.");
    if (!username || !password) {
      return setBrowseError("Enter a username and password to browse the server.");
    }
    setBrowseError(null);
    const newClient = clientFactory({ serverUrl, username, password });
    setClient(newClient);
    await openFolder(newClient, "/");
  }

  async function openFolder(openClient, path) {
    try {
      const entries = await openClient.listFolder(path);
      setBrowsing({ path, folders: entries.filter((entry) => entry.isFolder) });
    } catch (error) {
      setBrowseError(errorMessage(error, path));
    }
  }

  async function start() {
    setBrowseError(null);
    // Always build the client from the currently typed credentials: the
    // user may have edited them after browsing, and App connects with the
    // typed ones too — moves and thumbnails must share one credential set.
    const startClient = clientFactory({ serverUrl, username, password });
    writeJson(CONNECTION_KEY, { baseUrl: serverUrl, username });

    const stored = loadSortie(serverUrl, sourceFolder.path);
    if (stored) {
      // Resume: re-list the Source Folder and drop stored Decisions whose
      // files are gone, reporting the dropped count explicitly (Q27).
      let entries;
      try {
        entries = await startClient.listFolder(sourceFolder.path);
      } catch (error) {
        setStartError(errorMessage(error, sourceFolder.path));
        return;
      }
      const { decisions, droppedCount } = reconcileDecisions(
        stored.decisions,
        entries.map((entry) => entry.path),
      );
      setResume({ decisions, droppedCount, stored });
      return;
    }
    beginSortie({}, 0, null);
  }

  function beginSortie(decisions, droppedCount, stored) {
    // On resume, persist the reconciled Decisions right away so the store
    // no longer references dropped files even if the tab closes now.
    const sortie = stored
      ? { ...stored, decisions }
      : createSortie({ baseUrl: serverUrl, username, sourceFolder });
    if (stored) saveSortie(sortie);
    // Same rule as start(): the Sortie's client comes from the currently
    // typed credentials, never the (possibly stale) browse-time client.
    const startClient = clientFactory({ serverUrl, username, password });
    onStart({
      serverUrl,
      username,
      password,
      client: startClient,
      sortie,
      sourceFolder,
      decisions,
      droppedCount,
    });
  }

  const startDisabled = !validUrl(serverUrl) || !username || !password || !sourceFolder;

  return (
    <section>
      <h2>Connect</h2>
      {resume ? (
        <div>
          <p>
            Resuming your saved Sortie for {sourceFolder.name}.{" "}
            {resume.droppedCount > 0 && (
              <strong>
                {resume.droppedCount} saved{" "}
                {resume.droppedCount === 1 ? "Decision was" : "Decisions were"} dropped —
                those {resume.droppedCount === 1 ? "file is" : "files are"} no longer in the
                Source Folder.
              </strong>
            )}
          </p>
          <button
            onClick={() => beginSortie(resume.decisions, resume.droppedCount, resume.stored)}
          >
            Continue
          </button>
        </div>
      ) : (
        <>
          <p>
            <label>
              Server URL{" "}
              <input
                aria-label="Server URL"
                value={serverUrl}
                onChange={(event) => setServerUrl(event.target.value)}
                className="w-full"
              />
            </label>
          </p>
          <p>
            <label>
              Username{" "}
              <input
                aria-label="Username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
            </label>{" "}
            <label>
              Password{" "}
              <input
                aria-label="Password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
          </p>
          <p>
            <label>
              Theme{" "}
              <select
                aria-label="Theme"
                value={theme}
                onChange={(event) => chooseTheme(event.target.value)}
              >
                {THEMES.map((shipped) => (
                  <option key={shipped.name} value={shipped.name}>
                    {shipped.label}
                  </option>
                ))}
              </select>
            </label>
          </p>
          <p>
            <button onClick={browse}>Browse…</button>
          </p>
          <p>{sourceFolder ? `Source Folder: ${sourceFolder.path}` : "Source Folder: not chosen"}</p>
          {browsing && !resume && (
            <FolderBrowser
              browsing={browsing}
              onOpen={(path) => openFolder(client, path)}
              onUse={() => {
                setSourceFolder({ path: browsing.path, name: folderName(browsing.path) });
                setBrowsing(null);
              }}
            />
          )}
          {browseError && <p role="alert">{browseError}</p>}
          {startError && <p role="alert">{startError}</p>}
          <p>
            <button onClick={start} disabled={startDisabled}>
              Start sorting
            </button>
          </p>
        </>
      )}
    </section>
  );
}

function FolderBrowser({ browsing, onOpen, onUse }) {
  const { path, folders } = browsing;
  return (
    <div className="border border-border bg-bg-raised p-2 px-4">
      <h3>{path}</h3>
      {folders.length === 0 && <p>No subfolders.</p>}
      <ul>
        {folders.map((folder) => (
          <li key={folder.path}>
            <button onClick={() => onOpen(folder.path)}>{folder.name}</button>
          </li>
        ))}
      </ul>
      <button onClick={onUse}>Use this folder</button>
    </div>
  );
}

function validUrl(url) {
  try {
    new URL(url);
    return true;
  } catch {
    return false;
  }
}

function folderName(path) {
  return path === "/" ? "/" : path.split("/").pop();
}

function errorMessage(error, path) {
  if (error?.name === "WebDAVError") {
    if (error.status === 401 || error.status === 403) {
      return `Authentication failed (${error.status}). Check your username and password.`;
    }
    if (error.status === 404) {
      return `Folder ${path} was not found on the server (${error.status}).`;
    }
    return error.message;
  }
  return error?.message ?? "Unexpected error.";
}
