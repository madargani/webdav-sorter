// Complete screen (issue #7, terms: see ../GLOSSARY.md): the end of a
// Sortie. Reports the executed Batch — successes, retryable Failures,
// and terminal Conflicts (both files untouched, never retried).
//
// Prop contract:
//   results       Batch report from ExecuteScreen (issue #6):
//                 {results, succeeded, failed, conflicts}, results in
//                 queue order.
//   baseUrl       Server base URL, for the store side effects.
//   sourcePath    Source Folder path, identifies the stored Sortie.
//   client        WebDAV client (issue #1) — its move() is the retry
//                 re-batch's Move.
//   batchRunner   Injectable runBatch stand-in for tests (mirrors
//                 ExecuteScreen's seam).
//   stores        Injectable store functions, for tests:
//                 {clearSortie, recordRecentFolders}.
//   onReturnHome  () — App resets its state and shows the connect
//                 screen (URL/username remembered per issue #2,
//                 password dropped).
//
// No undo in v1 (Q15) — this report is the safety net.

import { useEffect, useState } from "react";
import { runBatch } from "../lib/batch.js";
import { clearSortie } from "../lib/sortie-store.js";
import { recordRecentFolders } from "../lib/recent-folders.js";

const EMPTY_REPORT = { results: [], succeeded: 0, failed: 0, conflicts: 0 };

// Module-level so the default prop never changes identity: the settling
// effect depends on `stores` and must not re-run on every render.
const DEFAULT_STORES = { clearSortie, recordRecentFolders };

export default function CompleteScreen({
  results,
  baseUrl,
  sourcePath,
  client,
  batchRunner = runBatch,
  stores = DEFAULT_STORES,
  onReturnHome,
}) {
  // The report shown; retries fold their re-batch into it.
  const [report, setReport] = useState(results ?? EMPTY_REPORT);
  const [retrying, setRetrying] = useState(false);

  // Settle each executed (re)batch: refresh Recent Folders from the
  // successful Moves (queue order; zero successes refreshes nothing)
  // and clear the stored Sortie once no retryable Failures remain —
  // Conflicts are terminal, so a conflicts-only Batch still settles.
  useEffect(() => {
    const destinations = report.results
      .filter((result) => result.ok)
      .map((result) => result.destination);
    if (destinations.length > 0) stores.recordRecentFolders(baseUrl, destinations);
    if (report.failed === 0) stores.clearSortie(baseUrl, sourcePath);
  }, [report, baseUrl, sourcePath, stores]);

  /** Re-run only the failed Moves (Conflicts excluded). */
  async function handleRetryFailed() {
    setRetrying(true);
    const failedMoves = report.results.filter((result) => !result.ok && !result.conflict);
    const decisions = Object.fromEntries(
      failedMoves.map((move) => [move.path, { type: "move", destination: move.destination }]),
    );
    const rerun = await batchRunner(decisions, undefined, { client });
    setReport(mergeReport(report, rerun));
    setRetrying(false);
  }

  const { succeeded, failed, conflicts } = report;
  const failures = report.results.filter((result) => !result.ok && !result.conflict);
  const conflictResults = report.results.filter((result) => !result.ok && result.conflict);

  return (
    <section className="mx-auto flex w-full max-w-md flex-col gap-4">
      <h2 className="text-lg text-fg-bright">Sortie complete</h2>

      {/* Succeeded Moves: the success slot. */}
      <p className="text-success">
        <span aria-hidden="true">✓ </span>Moved {succeeded}
      </p>

      {/* Retryable Failures: the warning slot. */}
      <div className="border border-border bg-bg-raised p-3">
        <h3 className="text-warning">
          <span aria-hidden="true">▲ </span>
          Failures {failed > 0 && `(${failed})`} — retryable
        </h3>
        {failed === 0 ? (
          <p className="text-fg-muted">None</p>
        ) : (
          <ul aria-label="Failures" className="list-none p-0">
            {failures.map((result) => (
              <li key={result.path}>
                {result.path} → {result.destination?.name}
              </li>
            ))}
          </ul>
        )}
        {failed > 0 && (
          <button type="button" onClick={handleRetryFailed} disabled={retrying} className="border-warning">
            Retry failed
          </button>
        )}
      </div>

      {/* Terminal Conflicts: the danger slot. */}
      <div className="border border-border bg-bg-raised p-3">
        <h3 className="text-danger">
          <span aria-hidden="true">✗ </span>
          Conflicts {conflicts > 0 && `(${conflicts})`} — both files untouched
        </h3>
        {conflicts === 0 ? (
          <p className="text-fg-muted">None</p>
        ) : (
          <ul aria-label="Conflicts" className="list-none p-0">
            {conflictResults.map((result) => (
              <li key={result.path}>
                {result.path} → {result.destination?.name} — both files untouched
              </li>
            ))}
          </ul>
        )}
      </div>

      <button type="button" onClick={onReturnHome}>
        Return to home
      </button>
    </section>
  );
}

/**
 * Fold a retry re-batch into the report shown. The re-batch covers
 * only the previously failed Moves: keep the settled outcomes
 * (successes and Conflicts) and take Failures (and any new Conflicts)
 * from the re-batch, preserving queue order.
 */
function mergeReport(previous, rerun) {
  const settled = previous.results.filter((result) => result.ok || result.conflict);
  return {
    results: [...settled, ...rerun.results],
    succeeded: previous.succeeded + rerun.succeeded,
    failed: rerun.failed,
    conflicts: previous.conflicts + rerun.conflicts,
  };
}
