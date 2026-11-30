// Four screens, one state machine (terms: see ./GLOSSARY.md).
//
//   connect → sort → review → execute → complete → connect
//
// App owns the wiring: credentials in memory (password never persisted),
// the WebDAV client instance, the Source Folder, and the Sortie's
// Decisions. ConnectScreen (#2), SortScreen (#3), the Review List (#5),
// Execute (#6), and Complete (#7) are implemented.

import { useState } from "react";
import ConnectScreen from "./screens/ConnectScreen.jsx";
import SortScreen from "./screens/SortScreen.jsx";
import ReviewScreen from "./screens/ReviewScreen.jsx";
import ExecuteScreen from "./screens/ExecuteScreen.jsx";
import CompleteScreen from "./screens/CompleteScreen.jsx";
import { revokeDecision, recordDecision } from "./lib/sortie-store.js";
import { getRecentFolders, recordRecentFolders } from "./lib/recent-folders.js";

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
  // Asset path reopened from the Review List; null = normal queue order.
  const [focusPath, setFocusPath] = useState(null);
  // Batch report from the executed Batch (issue #6), for the Complete
  // screen (issue #7).
  const [batchResults, setBatchResults] = useState(null);
  // Recent Folders, reactive: refreshed the moment a Destination Folder
  // is chosen (moved into state so the quick-choose updates mid-Sortie).
  const [recentFolders, setRecentFolders] = useState([]);

  function handleStart(start) {
    setConnection({
      serverUrl: start.serverUrl,
      username: start.username,
      password: start.password,
    });
    setClient(start.client);
    setSourceFolder(start.sourceFolder);
    setRecentFolders(getRecentFolders(start.serverUrl));
    // ConnectScreen (#2) sends the Sortie record it built (preserving
    // resume metadata like createdAt); Decisions persist from the start.
    setSortie(start.sortie);
    setDroppedCount(start.droppedCount);
    setFocusPath(null);
    setScreen(SCREENS.SORT);
  }

  /** Record one Decision; it is persisted synchronously by recordDecision.
   * Deciding an Asset reopened from Review returns the queue to normal
   * order (the new Decision replaced the old one). */
  function handleDecide(path, decision) {
    setSortie((previous) => recordDecision(previous, path, decision));
    setFocusPath((focused) => (focused === path ? null : focused));
    // Every Destination Folder choice refreshes Recent Folders (even a
    // re-decision that later changes — each choice promotes its folder).
    if (decision.type === "move" && connection) {
      setRecentFolders(recordRecentFolders(connection.serverUrl, [decision.destination]));
    }
  }

  /** Revoke one Asset's Decision (Back on the Sort screen); persists immediately. */
  function handleRevoke(path) {
    setSortie((previous) => revokeDecision(previous, path));
  }

  /** Return to home (issue #7): full reset for the next Sortie. The
   * stored Sortie was already cleared by the Complete screen once no
   * retryable Failures remained; the URL/username stay remembered via
   * the connection store (issue #2), the password is dropped. */
  function handleReturnHome() {
    setScreen(SCREENS.CONNECT);
    setConnection(null);
    setClient(null);
    setSourceFolder(null);
    setSortie(null);
    setDroppedCount(0);
    setFocusPath(null);
    setBatchResults(null);
    setRecentFolders([]);
  }

  return (
    <main className="mx-auto my-8 max-w-[720px]">
      <h1 className="mb-6 text-3xl font-bold uppercase tracking-widest text-fg-bright">
        WebDAV Sorter
      </h1>
      {screen === SCREENS.CONNECT && (
        <ConnectScreen onStart={handleStart} clientFactory={clientFactory} />
      )}
      {screen === SCREENS.SORT && (
        <SortScreen
          client={client}
          connection={connection}
          sourceFolder={sourceFolder}
          recent={recentFolders}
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
          decisions={sortie?.decisions ?? {}}
          onFinished={(results) => {
            setBatchResults(results);
            setScreen(SCREENS.COMPLETE);
          }}
        />
      )}
      {screen === SCREENS.COMPLETE && (
        <CompleteScreen
          results={batchResults}
          baseUrl={connection?.serverUrl}
          sourcePath={sourceFolder?.path}
          client={client}
          onReturnHome={handleReturnHome}
        />
      )}
    </main>
  );
}
