// Four screens, one state machine (terms: see ./GLOSSARY.md).
//
//   connect → sort → review → execute → complete → connect
//
// App owns the wiring: credentials in memory (password never persisted),
// the WebDAV client instance, the Source Folder, and the Sortie's
// Decisions. ConnectScreen (#2), SortScreen (#3), and the Review List
// (#5) are implemented; the later screens are stubs with their settled
// semantics written next to them.

import { useState } from "react";
import ConnectScreen from "./screens/ConnectScreen.jsx";
import SortScreen from "./screens/SortScreen.jsx";
import ReviewScreen from "./screens/ReviewScreen.jsx";
import { createSortie, recordDecision, saveSortie } from "./lib/sortie-store.js";
import { getRecentFolders } from "./lib/recent-folders.js";

const SCREENS = {
  CONNECT: "connect",
  SORT: "sort",
  REVIEW: "review",
  EXECUTE: "execute",
  COMPLETE: "complete",
};

/**
 * @param {Object} [props]
 * @param {(options: {serverUrl: string, username: string, password: string})
 *   => import("./lib/webdav.js").WebDAVClient} [props.clientFactory]
 *   Injectable WebDAV client factory, for tests.
 */
export default function App({ clientFactory } = {}) {
  const [screen, setScreen] = useState(SCREENS.CONNECT);

  // Sortie state, plumbed through for the later screens.
  const [connection, setConnection] = useState(null); // {serverUrl, username, password}
  const [client, setClient] = useState(null);
  const [sourceFolder, setSourceFolder] = useState(null);
  const [sortie, setSortie] = useState(null); // persisted Sortie record
  const [droppedCount, setDroppedCount] = useState(0);
  // Photo path reopened from the Review List; null = normal queue order.
  const [focusPath, setFocusPath] = useState(null);

  function handleStart(start) {
    setConnection({
      serverUrl: start.serverUrl,
      username: start.username,
      password: start.password,
    });
    setClient(start.client);
    setSourceFolder(start.sourceFolder);
    // ConnectScreen (#2) sends the reconciled Decisions but not the Sortie
    // record itself; rebuild one here so Decisions persist from the start.
    setSortie(
      start.sortie ?? {
        ...createSortie({
          baseUrl: start.serverUrl,
          username: start.username,
          sourceFolder: start.sourceFolder,
        }),
        decisions: start.decisions ?? {},
      },
    );
    setDroppedCount(start.droppedCount);
    setFocusPath(null);
    setScreen(SCREENS.SORT);
  }

  /** Record one Decision; it is persisted synchronously by recordDecision.
   * Deciding a photo reopened from Review returns the queue to normal
   * order (the new Decision replaced the old one). */
  function handleDecide(path, decision) {
    setSortie((previous) => recordDecision(previous, path, decision));
    setFocusPath((focused) => (focused === path ? null : focused));
  }

  /** Revoke one photo's Decision (Back on the Sort screen); persists immediately. */
  function handleRevoke(path) {
    setSortie((previous) => {
      const decisions = { ...previous.decisions };
      delete decisions[path];
      const updated = { ...previous, decisions, updatedAt: new Date().toISOString() };
      saveSortie(updated);
      return updated;
    });
  }

  return (
    <main style={{ fontFamily: "sans-serif", maxWidth: 720, margin: "2rem auto" }}>
      <h1>WebDAV Sorter</h1>
      {screen === SCREENS.CONNECT && (
        <ConnectScreen onStart={handleStart} clientFactory={clientFactory} />
      )}
      {screen === SCREENS.SORT && (
        <SortScreen
          client={client}
          connection={connection}
          sourceFolder={sourceFolder}
          recent={connection ? getRecentFolders(connection.serverUrl) : []}
          decisions={sortie?.decisions ?? {}}
          droppedCount={droppedCount}
          focusPath={focusPath}
          onDecide={handleDecide}
          onRevoke={handleRevoke}
          onDone={() => setScreen(SCREENS.REVIEW)}
        />
      )}
      {screen === SCREENS.REVIEW && (
        <ReviewScreen
          connection={connection}
          decisions={sortie?.decisions ?? {}}
          onReopen={(path) => {
            setFocusPath(path);
            setScreen(SCREENS.SORT);
          }}
          onConfirm={() => setScreen(SCREENS.EXECUTE)}
        />
      )}
      {screen === SCREENS.EXECUTE && (
        <ExecuteScreen
          client={client}
          onFinished={() => setScreen(SCREENS.COMPLETE)}
        />
      )}
      {screen === SCREENS.COMPLETE && (
        <CompleteScreen
          onReturnHome={() => setScreen(SCREENS.CONNECT)}
        />
      )}
    </main>
  );
}

// TODO ExecuteScreen (#6): Moves via the /dav proxy, 3 in parallel, one
//   retry per file; progress counted in files (Q26). Overwrite: F so
//   Conflicts fail safely (Q7). Skip-and-continue on Failure (Q8).

function ExecuteScreen({ onFinished }) {
  return (
    <section>
      <p>[progress bar — files moved so far / total]</p>
      <button onClick={onFinished}>Finished</button>
    </section>
  );
}

// TODO CompleteScreen (#7): status summary — successes, retryable
//   Failures, Conflicts (both files untouched). "Return to home" clears
//   the stored Sortie (clearSortie) and refreshes Recent Folders from the
//   executed Batch (Q12).

function CompleteScreen({ onReturnHome }) {
  return (
    <section>
      <p>[completion status]</p>
      <button onClick={onReturnHome}>Return to home</button>
    </section>
  );
}
