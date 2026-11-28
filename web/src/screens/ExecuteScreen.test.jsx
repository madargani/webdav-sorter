// Execute screen behavior tests (issue #6, terms: see ../GLOSSARY.md).
//
// The screen is rendered directly with its public props; the Batch
// runner is injected at the batchRunner seam (the real runBatch has its
// own tests, including the default client moveFn). The screen's job:
// run the Batch, show file-count progress, hand the results to
// onFinished so App can advance to Complete.

import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { StrictMode } from "react";
import { render, screen, cleanup, act, waitFor } from "@testing-library/react";
import ExecuteScreen from "./ExecuteScreen.jsx";

const CLIENT = { move: vi.fn(async () => ({ ok: true, conflict: false, status: 201 })) };

const DECISIONS = {
  "/Photos/a.jpg": { type: "move", destination: { path: "/Archive", name: "Archive" } },
  "/Photos/b.jpg": { type: "skip" },
  "/Photos/c.jpg": { type: "move", destination: { path: "/Archive/Family", name: "Family" } },
};

const RESULTS = {
  results: [
    { path: "/Photos/a.jpg", destination: { path: "/Archive", name: "Archive" }, ok: true, conflict: false },
    { path: "/Photos/c.jpg", destination: { path: "/Archive/Family", name: "Family" }, ok: true, conflict: false },
  ],
  succeeded: 2,
  failed: 0,
  conflicts: 0,
};

// A controllable runner: captures the opts, replays a scripted progress
// sequence, and resolves on demand.
function scriptedRunner(script = []) {
  let resolveBatch;
  const batch = new Promise((resolve) => (resolveBatch = resolve));
  const runner = vi.fn((decisions, moveFn, opts) => {
    for (const [moved, total] of script) opts.onProgress(moved, total);
    return batch;
  });
  return { runner, finish: (results) => resolveBatch(results ?? RESULTS) };
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("Execute screen progress", () => {
  it("shows the Batch progress in files, starting at 0 of N", async () => {
    const { runner } = scriptedRunner([[0, 2]]);
    render(
      <ExecuteScreen client={CLIENT} decisions={DECISIONS} onFinished={vi.fn()} batchRunner={runner} />,
    );

    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemin", "0");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "2");
    expect(screen.getByText(/0 of 2/i)).toBeInTheDocument();
  });

  it("shows the percent as its own readout alongside the count", async () => {
    const { runner } = scriptedRunner([[1, 2]]);
    render(
      <ExecuteScreen client={CLIENT} decisions={DECISIONS} onFinished={vi.fn()} batchRunner={runner} />,
    );

    expect(screen.getByText(/^50%$/)).toBeInTheDocument();
  });

  it("updates the count once per file as the Batch proceeds", async () => {
    // One step at a time: a script ending mid-Batch leaves that count on
    // screen (state updates settle; intermediate frames batch).
    const { runner: oneDone } = scriptedRunner([
      [0, 2],
      [1, 2],
    ]);
    render(
      <ExecuteScreen client={CLIENT} decisions={DECISIONS} onFinished={vi.fn()} batchRunner={oneDone} />,
    );
    expect(screen.getByText(/1 of 2/i)).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    expect(screen.getByText(/in progress/i)).toBeInTheDocument();
    cleanup();

    const { runner: allDone } = scriptedRunner([
      [0, 2],
      [1, 2],
      [2, 2],
    ]);
    render(
      <ExecuteScreen client={CLIENT} decisions={DECISIONS} onFinished={vi.fn()} batchRunner={allDone} />,
    );
    expect(screen.getByText(/2 of 2/i)).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");
    expect(screen.queryByText(/in progress/i)).not.toBeInTheDocument();
  });
});

describe("Execute screen StrictMode re-mount", () => {
  it("cancels the first effect run's Batch and completes exactly one on re-mount", async () => {
    // StrictMode (main.jsx) mounts, unmounts, remounts in development: the
    // first effect run's Batch must be cancelled by its cleanup, and the
    // re-mount's Batch is the one that finishes and calls onFinished.
    const runs = [];
    const runner = vi.fn(() => {
      let resolveBatch;
      const batch = new Promise((resolve) => (resolveBatch = resolve));
      runs.push({ batch, finish: (results) => resolveBatch(results ?? RESULTS) });
      return batch;
    });
    const onFinished = vi.fn();
    render(
      <StrictMode>
        <ExecuteScreen client={CLIENT} decisions={DECISIONS} onFinished={onFinished} batchRunner={runner} />
      </StrictMode>,
    );

    // StrictMode's double effect (mount → cleanup → mount): two runs
    // start, the first cancelled by its own cleanup.
    await waitFor(() => expect(runner).toHaveBeenCalledTimes(2));

    // The cancelled run's results must never surface.
    runs[0].finish(RESULTS);
    await act(async () => {});
    expect(onFinished).not.toHaveBeenCalled();

    runs[1].finish(RESULTS);
    await act(async () => {});

    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledWith(RESULTS);
  });
});

describe("Execute screen Batch handoff", () => {
  it("runs the Batch with the Sortie's Decisions via the injected runner", async () => {
    const { runner } = scriptedRunner();
    const onFinished = vi.fn();
    render(
      <ExecuteScreen client={CLIENT} decisions={DECISIONS} onFinished={onFinished} batchRunner={runner} />,
    );

    expect(runner).toHaveBeenCalledTimes(1);
    const [passedDecisions, , opts] = runner.mock.calls[0];
    expect(passedDecisions).toBe(DECISIONS);
    expect(opts).toHaveProperty("onProgress");
  });

  it("calls onFinished with the Batch results so App can advance to Complete", async () => {
    const { runner, finish } = scriptedRunner();
    const onFinished = vi.fn();
    render(
      <ExecuteScreen client={CLIENT} decisions={DECISIONS} onFinished={onFinished} batchRunner={runner} />,
    );

    await act(async () => finish(RESULTS));

    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledWith(RESULTS);
  });

  it("a Batch with no Moves finishes immediately with an empty report", async () => {
    const onFinished = vi.fn();
    const runner = vi.fn(async (decisions, moveFn, opts) => {
      opts.onProgress(0, 0);
      return { results: [], succeeded: 0, failed: 0, conflicts: 0 };
    });
    render(
      <ExecuteScreen client={CLIENT} decisions={{}} onFinished={onFinished} batchRunner={runner} />,
    );

    await act(async () => {});
    expect(onFinished).toHaveBeenCalledWith({ results: [], succeeded: 0, failed: 0, conflicts: 0 });
    expect(screen.getByText(/0 of 0/i)).toBeInTheDocument();
  });
});
