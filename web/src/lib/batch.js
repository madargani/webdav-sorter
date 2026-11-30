// Batch execution (issue #6, terms: see ../GLOSSARY.md).
//
// A Batch is the set of Moves executed together after the user confirms
// their Decisions. Moves go through the /dav proxy 3 in parallel; each
// file gets one automatic retry for a retryable Failure (network, 5xx,
// 423). A Conflict (412, Destination already exists — Overwrite: F keeps
// both files untouched) is terminal and never retried. Failures never
// stop the Batch: it skips and continues (Q8). Progress counts files,
// not bytes, and increments once per file, not per attempt (Q26).
//
// Completion order under concurrency is nondeterministic, so results
// stay in queue order and progress counts — never completion order —
// feed Recent Folders later (issue #4).

/**
 * Default moveFn: the WebDAV client's move (issue #1). Resolves with
 * `{ok, conflict, status, error?}` instead of throwing.
 */
function clientMove(fromPath, toPath, client) {
  return client.move(fromPath, toPath);
}

/** Strip trailing slashes from a Destination Folder path. */
function folderPath(path) {
  return String(path).replace(/\/+$/, "");
}

/**
 * Execute a Batch of Moves.
 *
 * @param {Object} decisions Decisions keyed by Asset path; only
 *   `type === "move"` entries become Moves, in queue (insertion) order.
 * @param {(fromPath: string, toPath: string, client: unknown) =>
 *   Promise<{ok: boolean, conflict: boolean, status: number, error?: Error}>} [moveFn]
 *   Injectable Move; defaults to the WebDAV client's move.
 * @param {Object} [options]
 * @param {unknown} [options.client] WebDAV client for the default moveFn.
 * @param {number} [options.concurrency=3] Moves in parallel (Q26).
 * @param {number} [options.retries=1] Automatic retries per file, for
 *   retryable Failures only (Q8).
 * @param {(moved: number, total: number) => void} [options.onProgress]
 *   Called with (0, total) up front, then once per completed file.
 * @returns {Promise<{results: Array<{path: string, destination: Object,
 *   ok: boolean, conflict: boolean, error?: Error}>,
 *   succeeded: number, failed: number, conflicts: number}>}
 *   Results in queue order, ready for the Complete screen (issue #7).
 */
export async function runBatch(decisions, moveFn, options = {}) {
  const { client, concurrency = 3, retries = 1, onProgress } = options;
  const move = moveFn ?? clientMove;

  const moves = Object.entries(decisions ?? {})
    .filter(([, decision]) => decision?.type === "move" && decision.destination?.path != null)
    .map(([path, decision]) => ({ path, destination: decision.destination }));

  const total = moves.length;
  const results = new Array(total);
  let moved = 0;
  onProgress?.(0, total);

  let next = 0;
  async function worker() {
    while (next < total) {
      const index = next++;
      const { path, destination } = moves[index];
      const toPath = `${folderPath(destination.path)}/${path.split("/").pop()}`;

      let outcome = await move(path, toPath, client);
      if (isRetryable(outcome) && retries > 0) {
        outcome = await move(path, toPath, client);
      }

      results[index] = {
        path,
        destination,
        ok: outcome.ok,
        conflict: Boolean(outcome.conflict),
        ...(outcome.error ? { error: outcome.error } : {}),
      };
      moved += 1;
      onProgress?.(moved, total);
    }
  }

  const workers = Array.from(
    { length: Math.max(1, Math.min(concurrency, total)) },
    () => worker(),
  );
  await Promise.all(workers);

  const succeeded = results.filter((r) => r.ok).length;
  const conflicts = results.filter((r) => !r.ok && r.conflict).length;
  return {
    results,
    succeeded,
    failed: total - succeeded - conflicts,
    conflicts,
  };
}

/** A Failure worth one automatic retry: network, 5xx, or 423 Locked. */
function isRetryable(outcome) {
  if (outcome.ok || outcome.conflict) return false;
  return outcome.status === 0 || outcome.status === 423 || outcome.status >= 500;
}
