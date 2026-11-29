// Complete screen behavior tests (issue #7, terms: see ../GLOSSARY.md).
//
// The screen is rendered directly with its public props; the Batch
// runner and the store function (Sortie clearing) are injected seams,
// so no network or localStorage is touched. The real runBatch / store
// have their own tests. The screen's job: report the Batch (successes,
// retryable Failures, terminal Conflicts), re-run only the failed Moves
// on demand, clear the stored Sortie once no retryable Failures remain,
// and hand control back. Recent Folders are NOT touched here: they are
// refreshed by Destination Folder choices during sorting (App).

import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, act, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import CompleteScreen from "./CompleteScreen.jsx";

const BASE_URL = "http://dav.test/";
const SOURCE_PATH = "/Photos";

// Queue order: a.jpg moved, b.jpg failed (retryable), c.jpg conflicted.
const MIXED_REPORT = {
  results: [
    { path: "/Photos/a.jpg", destination: { path: "/Archive", name: "Archive" }, ok: true, conflict: false },
    { path: "/Photos/b.jpg", destination: { path: "/Archive", name: "Archive" }, ok: false, conflict: false, error: new Error("network") },
    { path: "/Photos/c.jpg", destination: { path: "/Vault", name: "Vault" }, ok: false, conflict: true },
  ],
  succeeded: 1,
  failed: 1,
  conflicts: 1,
};

const CLEAN_REPORT = {
  results: [
    { path: "/Photos/a.jpg", destination: { path: "/Archive", name: "Archive" }, ok: true, conflict: false },
  ],
  succeeded: 1,
  failed: 0,
  conflicts: 0,
};

const CONFLICTS_ONLY_REPORT = {
  results: [
    { path: "/Photos/c.jpg", destination: { path: "/Vault", name: "Vault" }, ok: false, conflict: true },
  ],
  succeeded: 0,
  failed: 0,
  conflicts: 1,
};

function makeStores() {
  return {
    clearSortie: vi.fn(),
    recordRecentFolders: vi.fn(),
  };
}

function renderComplete({ report, batchRunner, stores = makeStores(), onReturnHome = vi.fn() } = {}) {
  render(
    <CompleteScreen
      results={report}
      baseUrl={BASE_URL}
      sourcePath={SOURCE_PATH}
      client={{}}
      batchRunner={batchRunner ?? vi.fn(async () => CLEAN_REPORT)}
      stores={stores}
      onReturnHome={onReturnHome}
    />,
  );
  return { stores, onReturnHome };
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("Complete screen status summary", () => {
  it("reports successes, retryable Failures, and Conflicts as distinct groups", () => {
    renderComplete({ report: MIXED_REPORT });

    expect(screen.getByText(/moved 1/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /failures \(1\)/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /conflicts \(1\)/i })).toBeInTheDocument();

    const failures = screen.getByRole("list", { name: /failures/i });
    expect(within(failures).getByText(/b\.jpg/)).toBeInTheDocument();
    const conflicts = screen.getByRole("list", { name: /conflicts/i });
    expect(within(conflicts).getByText(/c\.jpg/)).toBeInTheDocument();
    expect(within(conflicts).getByText(/both files untouched/i)).toBeInTheDocument();
  });

  it("offers Retry failed only when Failures remain", () => {
    renderComplete({ report: MIXED_REPORT });
    expect(screen.getByRole("button", { name: /retry failed/i })).toBeInTheDocument();

    cleanup();
    renderComplete({ report: CLEAN_REPORT });
    expect(screen.queryByRole("button", { name: /retry failed/i })).not.toBeInTheDocument();
  });
});

describe("Complete screen retry", () => {
  it("re-runs only the failed Moves — Conflicts are never retried", async () => {
    const user = userEvent.setup();
    const batchRunner = vi.fn(async () => ({
      results: [
        { path: "/Photos/b.jpg", destination: { path: "/Archive", name: "Archive" }, ok: true, conflict: false },
      ],
      succeeded: 1,
      failed: 0,
      conflicts: 0,
    }));
    renderComplete({ report: MIXED_REPORT, batchRunner });

    await user.click(screen.getByRole("button", { name: /retry failed/i }));

    expect(batchRunner).toHaveBeenCalledTimes(1);
    const [decisions] = batchRunner.mock.calls[0];
    expect(decisions).toEqual({
      "/Photos/b.jpg": { type: "move", destination: { path: "/Archive", name: "Archive" } },
    });
  });

  it("folds the re-run into the summary: failures gone, successes accumulate", async () => {
    const user = userEvent.setup();
    const batchRunner = vi.fn(async () => ({
      results: [
        { path: "/Photos/b.jpg", destination: { path: "/Archive", name: "Archive" }, ok: true, conflict: false },
      ],
      succeeded: 1,
      failed: 0,
      conflicts: 0,
    }));
    renderComplete({ report: MIXED_REPORT, batchRunner });

    await user.click(screen.getByRole("button", { name: /retry failed/i }));

    expect(screen.getByText(/moved 2/i)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: /failures/i })).not.toBeInTheDocument();
    // The Conflict stays listed: it is terminal, not consumed by the retry.
    expect(within(screen.getByRole("list", { name: /conflicts/i })).getByText(/c\.jpg/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /retry failed/i })).not.toBeInTheDocument();
  });

  it("disables Retry failed while a retry is in flight", async () => {
    const user = userEvent.setup();
    let resolveRetry;
    const batchRunner = vi.fn(() => new Promise((resolve) => (resolveRetry = resolve)));
    renderComplete({ report: MIXED_REPORT, batchRunner });

    await user.click(screen.getByRole("button", { name: /retry failed/i }));
    expect(screen.getByRole("button", { name: /retry failed/i })).toBeDisabled();

    await act(async () => resolveRetry(CLEAN_REPORT));
    expect(screen.queryByRole("button", { name: /retry failed/i })).not.toBeInTheDocument();
  });

  it("a retry that still fails leaves the retry action available — no dead end", async () => {
    const user = userEvent.setup();
    const batchRunner = vi.fn(async () => ({
      results: [
        { path: "/Photos/b.jpg", destination: { path: "/Archive", name: "Archive" }, ok: false, conflict: false, error: new Error("still down") },
      ],
      succeeded: 0,
      failed: 1,
      conflicts: 0,
    }));
    renderComplete({ report: MIXED_REPORT, batchRunner });

    await user.click(screen.getByRole("button", { name: /retry failed/i }));
    expect(screen.getByRole("heading", { name: /failures \(1\)/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /retry failed/i })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /retry failed/i }));
    expect(batchRunner).toHaveBeenCalledTimes(2);
  });
});

describe("Complete screen Sortie clearing", () => {
  it("keeps the stored Sortie while retryable Failures remain", () => {
    const { stores } = renderComplete({ report: MIXED_REPORT });
    expect(stores.clearSortie).not.toHaveBeenCalled();
  });

  it("clears the stored Sortie once no Failures remain — Conflicts are not Failures", () => {
    const { stores } = renderComplete({ report: CONFLICTS_ONLY_REPORT });
    expect(stores.clearSortie).toHaveBeenCalledWith(BASE_URL, SOURCE_PATH);
  });

  it("clears the stored Sortie after a retry that resolves every Failure", async () => {
    const user = userEvent.setup();
    const batchRunner = vi.fn(async () => ({
      results: [
        { path: "/Photos/b.jpg", destination: { path: "/Archive", name: "Archive" }, ok: true, conflict: false },
      ],
      succeeded: 1,
      failed: 0,
      conflicts: 0,
    }));
    const { stores } = renderComplete({ report: MIXED_REPORT, batchRunner });

    await user.click(screen.getByRole("button", { name: /retry failed/i }));
    expect(stores.clearSortie).toHaveBeenCalledWith(BASE_URL, SOURCE_PATH);
  });
});

describe("Complete screen Recent Folders", () => {
  // Recent Folders are refreshed by Destination Folder choices during
  // sorting (App), never by the executed Batch — the choice already
  // promoted its folder when it was made.
  it("does not refresh Recent Folders when the batch settles", () => {
    const { stores } = renderComplete({ report: CLEAN_REPORT });
    expect(stores.recordRecentFolders).not.toHaveBeenCalled();
  });

  it("does not refresh Recent Folders after a retry re-batch", async () => {
    const user = userEvent.setup();
    const batchRunner = vi.fn(async () => ({
      results: [
        { path: "/Photos/b.jpg", destination: { path: "/Archive", name: "Archive" }, ok: true, conflict: false },
      ],
      succeeded: 1,
      failed: 0,
      conflicts: 0,
    }));
    const { stores } = renderComplete({ report: MIXED_REPORT, batchRunner });

    await user.click(screen.getByRole("button", { name: /retry failed/i }));

    expect(stores.recordRecentFolders).not.toHaveBeenCalled();
  });
});

describe("Complete screen return home", () => {
  it("returns home", async () => {
    const user = userEvent.setup();
    const { onReturnHome } = renderComplete({ report: CLEAN_REPORT });

    await user.click(screen.getByRole("button", { name: /return to home/i }));
    expect(onReturnHome).toHaveBeenCalledTimes(1);
  });
});
