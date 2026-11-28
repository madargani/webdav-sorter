// RecentFolders quick-choose behavior tests (issue #15, terms: see
// ../GLOSSARY.md). The component is presentation over the Recent Folders
// list it is handed: one button per Destination Folder, most-recent
// first; choosing emits the Destination Folder to the caller, who owns
// the Decision. No network, no storage — the store's persistence
// semantics live in lib/recent-folders.js and are untouched here.

import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, within, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import RecentFolders from "./RecentFolders.jsx";

// Most-recent first, as getRecentFolders returns them.
const RECENT = [
  { path: "/Archive/2026", name: "2026", usedAt: "2026-11-28T10:00:00.000Z" },
  { path: "/Archive", name: "Archive", usedAt: "2026-11-27T10:00:00.000Z" },
  { path: "/Keep", name: "Keep", usedAt: "2026-11-26T10:00:00.000Z" },
];

afterEach(cleanup);

describe("RecentFolders quick-choose", () => {
  it("offers each Recent Folder as a one-click destination, most-recent first", () => {
    render(<RecentFolders recent={RECENT} onChoose={() => {}} />);

    const region = screen.getByRole("region", { name: /recent destination folders/i });
    const buttons = within(region).getAllByRole("button");
    expect(buttons.map((button) => button.textContent)).toEqual(["2026", "Archive", "Keep"]);
  });

  it("choosing emits only the Destination Folder — {path, name}, no store bookkeeping", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(<RecentFolders recent={RECENT} onChoose={onChoose} />);

    await user.click(screen.getByRole("button", { name: "Archive" }));

    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith({ path: "/Archive", name: "Archive" });
  });

  it("shows a muted empty state when there are no Recent Folders yet", () => {
    render(<RecentFolders recent={[]} onChoose={() => {}} />);

    const region = screen.getByRole("region", { name: /recent destination folders/i });
    expect(within(region).getByText(/no recent destination folders yet/i)).toBeInTheDocument();
    expect(within(region).queryByRole("button")).not.toBeInTheDocument();
  });
});
