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

import { useEffect, useState } from "react";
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

  // Start a Batch on every mount: in development StrictMode the first
  // effect run is immediately cleaned up (cancelled) and the re-mount
  // starts a fresh run, so exactly one Batch ever completes.
  useEffect(() => {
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

  // Terminal progress bar: 20 fixed cells, filled as the Batch proceeds.
  // Glyphs instead of a width style keep the readout pure slot-colored
  // text (no inline styles — spec #10).
  const CELLS = 20;
  const filled = total > 0 ? Math.round((moved / total) * CELLS) : 0;
  const bar = "█".repeat(filled) + "░".repeat(CELLS - filled);

  return (
    <section className="mx-auto flex w-full max-w-md flex-col gap-4">
      <h2 className="text-lg text-fg-bright">Executing Batch</h2>
      <p id="batch-progress-label" className="text-fg-muted">Moving photos…</p>
      <div className="flex flex-col gap-2 border border-border bg-bg-raised p-4">
        <p className="text-4xl text-fg-bright">{percent}%</p>
        <div
          role="progressbar"
          aria-labelledby="batch-progress-label"
          aria-valuemin="0"
          aria-valuemax={String(total)}
          aria-valuenow={String(moved)}
          aria-valuetext={`Moved ${moved} of ${total}, ${percent}%`}
          className="text-xl leading-none"
        >
          <span aria-hidden="true" className="text-primary">{bar}</span>
        </div>
        <p>
          Moved {moved} of {total} {total > 0 && moved < total ? "— in progress" : ""}
        </p>
      </div>
    </section>
  );
}
