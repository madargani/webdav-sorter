// Review List behavior tests (issue #5). The screen is rendered directly
// with its public props; the thumbnail loader is mocked at the existing
// thumbLoaderFactory seam (the real loader has its own tests). The
// row → sort-screen round trip lives in App.test.jsx at App's
// clientFactory seam.

import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ReviewScreen from "./ReviewScreen.jsx";

const CONNECTION = { serverUrl: "https://dav.example.com/", username: "alice", password: "secret" };

// One move, one skip, one move into a nested Destination Folder — and a
// Video Asset (issue #19): the Review List treats it like any Photo.
const DECISIONS = {
  "/Photos/a.jpg": { type: "move", destination: { path: "/Archive", name: "Archive" }, decidedAt: "…" },
  "/Photos/b.jpg": { type: "skip", decidedAt: "…" },
  "/Photos/c.cr2": { type: "move", destination: { path: "/Archive/Family", name: "Family" }, decidedAt: "…" },
  "/Photos/clip.mp4": { type: "skip", decidedAt: "…" },
};

beforeEach(() => {
  // jsdom lacks object URLs; the screen's contract is to release what it
  // creates when a row unmounts.
  URL.createObjectURL = vi.fn(() => `blob:${Math.random()}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

function renderReview({ decisions = DECISIONS, thumbs = {}, posters = {}, ...overrides } = {}) {
  const props = {
    decisions,
    connection: CONNECTION,
    // Loader seams: resolve with an object URL per path, null = no preview.
    thumbLoaderFactory: () => async (photo) => thumbs[photo.path] ?? null,
    posterLoaderFactory: () => async (asset) => posters[asset.path] ?? null,
    onReopen: vi.fn(),
    onConfirm: vi.fn(),
    ...overrides,
  };
  render(<ReviewScreen {...props} />);
  return props;
}

describe("Review List rendering", () => {
  it("lists every Decision: preview, filename, and the chosen Destination Folder or Skip", async () => {
    renderReview({
      thumbs: { "/Photos/a.jpg": "blob:a", "/Photos/b.jpg": "blob:b" },
      posters: { "/Photos/clip.mp4": "blob:clip" },
    });

    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(4);

    const rowA = within(screen.getByText("a.jpg").closest("li"));
    expect(await rowA.findByRole("img", { name: "a.jpg" })).toHaveAttribute("src", "blob:a");
    expect(rowA.getByText(/archive/i)).toBeInTheDocument();

    const rowB = within(screen.getByText("b.jpg").closest("li"));
    expect(await rowB.findByRole("img", { name: "b.jpg" })).toBeInTheDocument();
    expect(rowB.getByText("Skip")).toBeInTheDocument();

    const rowC = within(screen.getByText("c.cr2").closest("li"));
    expect(rowC.getByText(/family/i)).toBeInTheDocument();
  });

  it("shows a Video row with its Poster Frame, like any Photo (issue #19)", async () => {
    renderReview({ posters: { "/Photos/clip.mp4": "blob:clip" } });

    const rowClip = within(screen.getByText("clip.mp4").closest("li"));
    const img = await rowClip.findByRole("img", { name: "clip.mp4" });
    expect(img).toHaveAttribute("src", "blob:clip");
    expect(rowClip.getByText("Skip")).toBeInTheDocument();
  });

  it("shows a no-preview card for rows whose Asset yields no preview", async () => {
    renderReview({ thumbs: { "/Photos/a.jpg": "blob:a" } }); // others miss

    const rowB = screen.getByText("b.jpg").closest("li");
    expect(await within(rowB).findByText(/no preview available/i)).toBeInTheDocument();
    expect(within(screen.getByText("c.cr2").closest("li")).getByText(/no preview available/i)).toBeInTheDocument();
    expect(
      await within(screen.getByText("clip.mp4").closest("li")).findByText(/no preview available/i),
    ).toBeInTheDocument();
  });

  it("releases the row preview's object URL when the list unmounts", async () => {
    renderReview({ thumbs: { "/Photos/a.jpg": "blob:a" } });
    await screen.findByRole("img", { name: "a.jpg" });

    cleanup();

    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:a");
  });
});

describe("Review List is read-only", () => {
  it("a row's only action is reopening that Asset in the sorting screen", async () => {
    const user = userEvent.setup();
    const { onReopen } = renderReview();

    // No editing controls: the only buttons are one Reopen per row + Confirm.
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(5);
    expect(screen.getAllByRole("button", { name: /reopen /i })).toHaveLength(4);

    await user.click(screen.getByRole("button", { name: "Reopen b.jpg" }));

    expect(onReopen).toHaveBeenCalledWith("/Photos/b.jpg");
    expect(onReopen).toHaveBeenCalledTimes(1);
  });
});

describe("Review List Confirm", () => {
  it("Confirm proceeds to execution", async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderReview();

    await user.click(screen.getByRole("button", { name: /confirm & execute/i }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("an empty Review is reachable; Confirm is disabled with zero Decisions", async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderReview({ decisions: {} });

    expect(screen.getByText(/no decisions yet/i)).toBeInTheDocument();
    const confirm = screen.getByRole("button", { name: /confirm & execute/i });
    expect(confirm).toBeDisabled();

    await user.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
