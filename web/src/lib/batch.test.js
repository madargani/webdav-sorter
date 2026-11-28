// Batch execution behavior tests (issue #6, terms: see ../GLOSSARY.md).
//
// runBatch is a pure seam: the Moves are fakes we control (ordered,
// manually resolved) so concurrency, retry, and progress are observed
// deterministically — no timers, no network. Skip Decisions are not
// Moves and never enter the queue.

import { describe, it, expect, vi } from "vitest";
import { runBatch } from "./batch.js";

const OK = { ok: true, conflict: false, status: 201 };
const CONFLICT = { ok: false, conflict: true, status: 412 };
const LOCKED = { ok: false, conflict: false, status: 423 };
const SERVER_ERROR = { ok: false, conflict: false, status: 503 };
const NETWORK = { ok: false, conflict: false, status: 0, error: new Error("offline") };
const MISSING_FOLDER = { ok: false, conflict: false, status: 409 };

// n move Decisions into /Archive, keyed by photo path in queue order.
function decisions(n) {
  const entries = {};
  for (let i = 1; i <= n; i++) {
    entries[`/Photos/f${i}.jpg`] = {
      type: "move",
      destination: { path: "/Archive", name: "Archive" },
    };
  }
  return entries;
}

// A moveFn whose every call resolves with the same outcome.
function fakeMove(outcome, calls = []) {
  return async (from, to) => {
    calls.push([from, to]);
    return outcome;
  };
}

describe("runBatch results", () => {
  it("Moves each photo into its Destination Folder and reports the outcome per file", async () => {
    const calls = [];
    const report = await runBatch(decisions(2), fakeMove(OK, calls));

    expect(calls).toEqual([
      ["/Photos/f1.jpg", "/Archive/f1.jpg"],
      ["/Photos/f2.jpg", "/Archive/f2.jpg"],
    ]);
    expect(report).toEqual({
      results: [
        { path: "/Photos/f1.jpg", destination: { path: "/Archive", name: "Archive" }, ok: true, conflict: false },
        { path: "/Photos/f2.jpg", destination: { path: "/Archive", name: "Archive" }, ok: true, conflict: false },
      ],
      succeeded: 2,
      failed: 0,
      conflicts: 0,
    });
  });

  it("keeps results in queue order regardless of completion order", async () => {
    // The second file finishes first; the report is still ordered f1, f2.
    const report = await runBatch(decisions(2), async (from) =>
      from.endsWith("f2.jpg") ? OK : await new Promise((r) => setTimeout(r, 0, OK)),
    );
    expect(report.results.map((r) => r.path)).toEqual(["/Photos/f1.jpg", "/Photos/f2.jpg"]);
  });

  it("Skip Decisions are not Moves: they never enter the queue", async () => {
    const calls = [];
    const report = await runBatch(
      {
        "/Photos/keep.jpg": { type: "skip" },
        "/Photos/f1.jpg": { type: "move", destination: { path: "/Archive", name: "Archive" } },
      },
      fakeMove(OK, calls),
    );

    expect(calls).toHaveLength(1);
    expect(report.succeeded).toBe(1);
    expect(report.results.map((r) => r.path)).toEqual(["/Photos/f1.jpg"]);
  });

  it("an empty Batch resolves with an empty report", async () => {
    const report = await runBatch({}, fakeMove(OK));
    expect(report).toEqual({ results: [], succeeded: 0, failed: 0, conflicts: 0 });
  });
});

describe("runBatch counts Conflicts and Failures separately", () => {
  it("a Conflict (412) is terminal: both files untouched, never retried", async () => {
    const calls = [];
    const report = await runBatch(decisions(1), fakeMove(CONFLICT, calls));

    expect(calls).toHaveLength(1);
    expect(report.results[0]).toMatchObject({ ok: false, conflict: true });
    expect(report).toMatchObject({ succeeded: 0, failed: 0, conflicts: 1 });
  });

  it("a non-retryable Failure (409, stale Destination) is reported, not retried", async () => {
    const calls = [];
    const report = await runBatch(decisions(1), fakeMove(MISSING_FOLDER, calls));

    expect(calls).toHaveLength(1);
    expect(report.results[0]).toMatchObject({ ok: false, conflict: false });
    expect(report.results[0]).not.toHaveProperty("error");
    expect(report).toMatchObject({ failed: 1, conflicts: 0 });
  });
});

describe("runBatch retry", () => {
  it.each([SERVER_ERROR, LOCKED, NETWORK])(
    "a retryable Failure (%j status) is retried exactly once and can succeed",
    async (failure) => {
      let calls = 0;
      const report = await runBatch(decisions(1), async () => (++calls === 1 ? failure : OK));

      expect(calls).toBe(2);
      expect(report.succeeded).toBe(1);
    },
  );

  it("a Failure that fails both attempts stays a Failure — the batch does not treat it as success", async () => {
    const report = await runBatch(decisions(1), fakeMove(SERVER_ERROR));
    expect(report).toMatchObject({ succeeded: 0, failed: 1 });
  });
});

describe("runBatch skip-and-continue", () => {
  it("a Failure never stops the Batch: later files still Move", async () => {
    const report = await runBatch(decisions(3), async (from) =>
      from.endsWith("f2.jpg") ? SERVER_ERROR : OK,
    );

    expect(report).toMatchObject({ succeeded: 2, failed: 1, conflicts: 0 });
  });

  it("a Conflict never stops the Batch either", async () => {
    const report = await runBatch(decisions(2), async (from) =>
      from.endsWith("f1.jpg") ? CONFLICT : OK,
    );
    expect(report).toMatchObject({ succeeded: 1, conflicts: 1 });
  });
});

describe("runBatch concurrency", () => {
  // A moveFn that holds each call open until released, tracking how many
  // are in flight at once.
  function gatedMove(state) {
    return () =>
      new Promise((resolve) => {
        state.inFlight += 1;
        state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
        state.release.push(() => {
          state.inFlight -= 1;
          resolve(OK);
        });
      });
  }

  async function settle() {
    await Promise.resolve();
    await Promise.resolve();
  }

  it("runs at most 3 Moves in parallel", async () => {
    const state = { inFlight: 0, maxInFlight: 0, release: [] };
    const batch = runBatch(decisions(7), gatedMove(state));
    await settle();

    expect(state.maxInFlight).toBe(3);

    // Release wave by wave: freeing a slot lets the next file start.
    while (state.release.length > 0) {
      state.release.splice(0).forEach((release) => release());
      await settle();
    }
    expect((await batch).succeeded).toBe(7);
    expect(state.maxInFlight).toBe(3);
  });

  it("starts every file eventually, in queue-order waves", async () => {
    const state = { inFlight: 0, maxInFlight: 0, release: [] };
    const calls = [];
    const batch = runBatch(decisions(5), (from, to) => {
      calls.push(from);
      return gatedMove(state)(from, to);
    });
    await settle();

    expect(calls).toEqual(["/Photos/f1.jpg", "/Photos/f2.jpg", "/Photos/f3.jpg"]);
    state.release.splice(0).forEach((r) => r());
    await settle();
    expect(calls.slice(3)).toEqual(["/Photos/f4.jpg", "/Photos/f5.jpg"]);

    state.release.splice(0).forEach((r) => r());
    expect((await batch).succeeded).toBe(5);
  });
});

describe("runBatch progress", () => {
  it("counts files, incrementing once per file (not per attempt)", async () => {
    const onProgress = vi.fn();
    // f1 needs a retry but still counts once.
    let calls = 0;
    await runBatch(decisions(2), async () => (++calls === 1 ? SERVER_ERROR : OK), { onProgress });

    expect(onProgress).toHaveBeenCalledTimes(3); // 0 of 2, then 1, then 2
    expect(onProgress).toHaveBeenNthCalledWith(1, 0, 2);
    expect(onProgress).toHaveBeenNthCalledWith(3, 2, 2);
  });

  it("reports every file exactly once as the Batch proceeds", async () => {
    const onProgress = vi.fn();
    await runBatch(decisions(3), fakeMove(OK), { onProgress });

    const counts = onProgress.mock.calls.map(([moved]) => moved);
    expect(counts).toEqual([0, 1, 2, 3]);
  });
});

describe("runBatch moveFn default", () => {
  it("defaults to the WebDAV client's move (Overwrite: F seam, issue #1)", async () => {
    const client = { move: vi.fn(async () => OK) };
    const report = await runBatch(decisions(1), undefined, { client });

    expect(client.move).toHaveBeenCalledWith("/Photos/f1.jpg", "/Archive/f1.jpg");
    expect(report.succeeded).toBe(1);
  });
});
