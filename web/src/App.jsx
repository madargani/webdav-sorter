// Four screens, one state machine (terms: see ./GLOSSARY.md).
//
//   connect → sort → review → execute → complete → connect
//
// App owns the wiring: credentials in memory (password never persisted),
// the WebDAV client instance, the Source Folder, and the Sortie's
// Decisions. ConnectScreen (#2) is implemented; the later screens are
// stubs with their settled semantics written next to them.

import { useState } from "react";
import ConnectScreen from "./screens/ConnectScreen.jsx";
import { createSortie, recordDecision } from "./lib/sortie-store.js";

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

  function handleStart(start) {
    setConnection({
      serverUrl: start.serverUrl,
      username: start.username,
      password: start.password,
    });
    setClient(start.client);
    setSourceFolder(start.sourceFolder);
    setSortie(start.sortie);
    setDroppedCount(start.droppedCount);
    setScreen(SCREENS.SORT);
  }

  /** Record one Decision (later tickets call this from the Sort screen);
   * it is persisted synchronously by recordDecision. */
  function handleDecide(path, decision) {
    setSortie((previous) => recordDecision(previous, path, decision));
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
          sourceFolder={sourceFolder}
          decisions={sortie?.decisions ?? {}}
          droppedCount={droppedCount}
          onDecide={handleDecide}
          onDone={() => setScreen(SCREENS.REVIEW)}
        />
      )}
      {screen === SCREENS.REVIEW && (
        <ReviewScreen
          decisions={sortie?.decisions ?? {}}
          onEdit={() => setScreen(SCREENS.SORT)}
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

// TODO SortScreen (#3): photos ordered by last-modified, oldest first (Q20).
//   Per photo: browse live Destination tree (no folder creation, Q3),
//   three Recent Folders (Q12), Skip, Done (partial sorties valid, Q14).
//   Back = reopen previous photo, revoking its Decision; disabled at the
//   first photo (Q25). Decisions persist to localStorage as they're made
//   via onDecide.

function SortScreen({ onDone }) {
  return (
    <section>
      <p>[swipe UI — one photo at a time]</p>
      <button disabled>Back</button>
      <button>Skip</button>
      <button>Choose folder…</button>
      <button onClick={onDone}>Done</button>
    </section>
  );
}

// TODO ReviewScreen (#5): read-only list of Decisions (Q13). A row's only
//   action is reopening that photo in the sorting screen.

function ReviewScreen({ onEdit, onConfirm }) {
  return (
    <section>
      <p>[read-only Decision list]</p>
      <button onClick={onEdit}>Edit row (→ sorting screen)</button>
      <button onClick={onConfirm}>Confirm &amp; execute</button>
    </section>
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
