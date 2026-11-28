// Execute Batch (issue #6, terms: see ../GLOSSARY.md): run the
// confirmed Decisions as a Batch of server-side Moves through the /dav
// proxy, 3 in parallel, one automatic retry per retryable Failure,
// skip-and-continue, Conflicts terminal. Progress counts files, not
// bytes (Q26).
//
// Prop contract:
//   client      WebDAV client (issue #1) — its move() is the Batch's Move.
//   decisions   All confirmed Decisions, keyed by photo path; runBatch
//               queues only the move Decisions, in queue order.
//   onFinished  (results) — the Batch report
//               {results, succeeded, failed, conflicts}, for the Complete
//               screen (issue #7).
//   batchRunner  Injectable runBatch stand-in for tests (mirrors App's
//               clientFactory seam).

import { useEffect, useRef, useState } from "react";
import { runBatch } from "../lib/batch.js";

export default function ExecuteScreen({
  client,
  decisions = {},
  onFinished,
  batchRunner = runBatch,
}) {
  // Files moved so far / total files in the Batch. Total is 0 until the
  // runner reports it, so start both at 0 ("Moving 0 of 0" never shows:
  // an empty Batch resolves immediately).
  const [progress, setProgress] = useState({ moved: 0, total: 0 });

  // Run the Batch once on mount. A ref guards the double-invocation of
  // effects in development StrictMode.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;

    let active = true;
    batchRunner(decisions, undefined, {
      client,
      onProgress: (moved, total) => {
        if (active) setProgress({ moved, total });
      },
    }).then((results) => {
      if (active) onFinished(results);
    });
    return () => {
      active = false;
    };
  }, [batchRunner, client, decisions, onFinished]);

  const { moved, total } = progress;
  const percent = total > 0 ? Math.round((moved / total) * 100) : 0;

  return (
    <section>
      <h2>Executing Batch</h2>
      <p id="batch-progress-label">Moving photos…</p>
      <progress
        role="progressbar"
        aria-labelledby="batch-progress-label"
        aria-valuemin="0"
        aria-valuemax={String(total)}
        aria-valuenow={String(moved)}
        max={total}
        value={moved}
        style={{ width: "100%" }}
      />
      <p>
        Moved {moved} of {total} {percent}% {total > 0 && moved < total ? "— in progress" : ""}
      </p>
    </section>
  );
}
