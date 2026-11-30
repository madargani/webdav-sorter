// Connect screen (see ../GLOSSARY.md): enter the server and credentials,
// pick the Source Folder by browsing the live tree via PROPFIND, and start
// a Sortie. The password lives in memory only; the server URL and username
// may be remembered in localStorage. If a Sortie is already stored for
// this server + Source Folder, its Decisions are resumed — after
// re-listing the folder, any stored Decisions whose files are gone are
// dropped and the dropped count is shown explicitly, never silently.

import { useEffect, useState } from "react";
import { WebDAVClient } from "../lib/webdav.js";
import { loadServerConfig } from "../lib/server-config.js";
import DirectoryPicker from "../components/DirectoryPicker.jsx";
import { CONNECTION_KEY, createSortie, loadSortie, reconcileDecisions, saveSortie } from "../lib/sortie-store.js";
import { readJson, writeJson } from "../lib/storage.js";
import { getStoredTheme, setTheme, THEMES } from "../lib/theme.js";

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
 * @param {() => Promise<{webdavBaseUrl: string|null}>} [props.configLoader]
 *   Loads pin state from the server (default: GET /config). Injectable
 *   for tests. Pinned deployments hide the host input and always connect
 *   to the pinned base (issue #21, ADR 0002) — the server is the single
 *   source of truth for the pin.
 */
export default function ConnectScreen({
  onStart,
  clientFactory = DEFAULT_CLIENT_FACTORY,
  configLoader = loadServerConfig,
}) {
  const remembered = readJson(CONNECTION_KEY);
  const [serverUrl, setServerUrl] = useState(remembered?.baseUrl ?? "");
  const [pinnedBaseUrl, setPinnedBaseUrl] = useState(null);
  const [username, setUsername] = useState(remembered?.username ?? "");
  const [password, setPassword] = useState("");
  const [sourceFolder, setSourceFolder] = useState(null);
  const [browseError, setBrowseError] = useState(null);
  const [pickerClient, setPickerClient] = useState(null); // WebDAVClient for the modal
  const [pickerOpen, setPickerOpen] = useState(false);
  const [resume, setResume] = useState(null); // {decisions, droppedCount} | null
  const [startError, setStartError] = useState(null);
  // Theme selector (ticket #14): reflects the stored choice; changing
  // it goes straight through setTheme, which applies and persists it.
  // Applying the stored theme at boot is main.jsx's job — one owner.
  const [theme, setThemeState] = useState(getStoredTheme);

  // Learn pin state from the server (issue #21): when the deployment
  // pins WEBDAV_BASE_URL the user never types a host — the pinned base
  // becomes serverUrl, and the input below is not rendered. Unpinned or
  // unreachable /config leaves today's behavior untouched.
  useEffect(() => {
    let alive = true;
    configLoader().then((config) => {
      if (!alive || !config.webdavBaseUrl) return;
      setPinnedBaseUrl(config.webdavBaseUrl);
      setServerUrl(config.webdavBaseUrl);
    });
    return () => {
      alive = false;
    };
  }, [configLoader]);

  function chooseTheme(name) {
    setTheme(name);
    setThemeState(name);
  }

  // Browse… opens the modal DirectoryPicker against a client built from
  // the typed credentials; the inline browser is gone (ticket #12).
  function browse() {
    setStartError(null);
    setResume(null);
    if (!validUrl(serverUrl)) return setBrowseError("Enter a valid server URL.");
    if (!username || !password) {
      return setBrowseError("Enter a username and password to browse the server.");
    }
    setBrowseError(null);
    setPickerClient(clientFactory({ serverUrl, username, password }));
    setPickerOpen(true);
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
    <section className="flex flex-col gap-4">
      <h2 className="border-b border-border pb-2 text-xl font-bold uppercase tracking-widest text-fg-bright">
        Connect
      </h2>
      {resume ? (
        <div>
          <p>
            Resuming your saved Sortie for {sourceFolder.name}.{" "}
            {resume.droppedCount > 0 && (
              <strong>
                {resume.droppedCount} saved{" "}
                {resume.droppedCount === 1 ? "Decision was" : "Decisions were"} dropped —
                those {resume.droppedCount === 1 ? "Asset is" : "Assets are"} no longer in the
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
            {!pinnedBaseUrl && (
              <label>
                Server URL{" "}
                <input
                  aria-label="Server URL"
                  value={serverUrl}
                  onChange={(event) => setServerUrl(event.target.value)}
                  className="w-full"
                />
              </label>
            )}
          </p>
          <p>
            <label>
              Username{" "}
              <input
                aria-label="Username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
            </label>
          </p>
          <p>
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
          {pickerOpen && pickerClient && (
            <DirectoryPicker
              client={pickerClient}
              title="Choose the Source Folder"
              confirmLabel="Set Source Folder"
              onConfirm={(folder) => {
                setSourceFolder(folder);
                setPickerOpen(false);
              }}
              onCancel={() => setPickerOpen(false)}
            />
          )}
          {browseError && <p role="alert">{browseError}</p>}
          {startError && <p role="alert">{startError}</p>}
          <p className="flex justify-center">
            <button onClick={start} disabled={startDisabled}>
              Start sorting
            </button>
          </p>
        </>
      )}
    </section>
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
