// Four screens, one state machine (terms: see ../GLOSSARY.md).
//
//   connect → sort → review → execute → complete → connect
//
// This file is the skeleton: the screens are stubs with the settled
// semantics written next to them. Each becomes its own component.

import { useState } from "react";

const SCREENS = {
  CONNECT: "connect",
  SORT: "sort",
  REVIEW: "review",
  EXECUTE: "execute",
  COMPLETE: "complete",
};

export default function App() {
  const [screen, setScreen] = useState(SCREENS.CONNECT);

  return (
    <main style={{ fontFamily: "sans-serif", maxWidth: 720, margin: "2rem auto" }}>
      <h1>WebDAV Sorter</h1>
      {screen === SCREENS.CONNECT && (
        <ConnectScreen
          onStart={() => setScreen(SCREENS.SORT)}
        />
      )}
      {screen === SCREENS.SORT && (
        <SortScreen
          onDone={() => setScreen(SCREENS.REVIEW)}
        />
      )}
      {screen === SCREENS.REVIEW && (
        <ReviewScreen
          onEdit={() => setScreen(SCREENS.SORT)}
          onConfirm={() => setScreen(SCREENS.EXECUTE)}
        />
      )}
      {screen === SCREENS.EXECUTE && (
        <ExecuteScreen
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

// TODO ConnectScreen: server URL, username, password, Source Folder.
//   Password lives in memory only; URL + username may be remembered (Q6).
//   Sortie state is resumable via localStorage keyed by server + Source
//   Folder (Q9); on resume, re-list the folder and explicitly report how
//   many stored Decisions were dropped for missing files (Q27).

function ConnectScreen({ onStart }) {
  return (
    <section>
      <p>[connect form — server URL, username, password, Source Folder]</p>
      <button onClick={onStart}>Sort</button>
    </section>
  );
}

// TODO SortScreen: photos ordered by last-modified, oldest first (Q20).
//   Per photo: browse live Destination tree (no folder creation, Q3),
//   three Recent Folders (Q12), Skip, Done (partial sorties valid, Q14).
//   Back = reopen previous photo, revoking its Decision; disabled at the
//   first photo (Q25). Decisions persist to localStorage as they're made.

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

// TODO ReviewScreen: read-only list of Decisions (Q13). A row's only action
//   is reopening that photo in the sorting screen.

function ReviewScreen({ onEdit, onConfirm }) {
  return (
    <section>
      <p>[read-only Decision list]</p>
      <button onClick={onEdit}>Edit row (→ sorting screen)</button>
      <button onClick={onConfirm}>Confirm &amp; execute</button>
    </section>
  );
}

// TODO ExecuteScreen: Moves via the /dav proxy, 3 in parallel, one retry
//   per file; progress counted in files (Q26). Overwrite: F so Conflicts
//   fail safely (Q7). Skip-and-continue on Failure (Q8).

function ExecuteScreen({ onFinished }) {
  return (
    <section>
      <p>[progress bar — files moved so far / total]</p>
      <button onClick={onFinished}>Finished</button>
    </section>
  );
}

// TODO CompleteScreen: status summary — successes, retryable Failures,
//   Conflicts (both files untouched). "Return to home" clears the stored
//   Sortie and refreshes Recent Folders from the executed Batch (Q12).

function CompleteScreen({ onReturnHome }) {
  return (
    <section>
      <p>[completion status]</p>
      <button onClick={onReturnHome}>Return to home</button>
    </section>
  );
}
