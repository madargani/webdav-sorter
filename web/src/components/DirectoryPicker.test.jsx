// Tests for the shared DirectoryPicker modal (ticket #12, terms: see
// ../GLOSSARY.md). Tested at the component seam with a stubbed WebDAV
// client (the injectable `client` seam, mirroring lib/webdav.js); only
// external behavior is asserted — roles, labels, rendered text, and
// interaction outcomes — never styling.

import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DirectoryPicker from "./DirectoryPicker.jsx";

const CONFIRM_LABEL = "Set Source Folder";
const TITLE = "Choose the Source Folder";

// Tiny server tree: files must be filtered out, folders kept.
const TREE = {
  "/": [
    { name: "Photos", path: "/Photos", isFolder: true },
    { name: "docs", path: "/docs", isFolder: true },
    { name: "readme.txt", path: "/readme.txt", isFolder: false },
  ],
  "/Photos": [{ name: "nested", path: "/Photos/nested", isFolder: true }],
  "/docs": [],
};

function treeClient(tree = TREE) {
  return {
    listFolder: vi.fn(async (path) => (tree[path] ?? []).filter((entry) => entry.isFolder)),
  };
}

function renderPicker(client, { confirmLabel = CONFIRM_LABEL, title = TITLE } = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(
    <DirectoryPicker
      client={client}
      title={title}
      confirmLabel={confirmLabel}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />,
  );
  return { onConfirm, onCancel };
}

describe("DirectoryPicker", () => {
  it("opens as a modal dialog with the configured title and lists the root's folders", async () => {
    const client = treeClient();
    renderPicker(client, { title: "Pick a destination" });

    const dialog = await screen.findByRole("dialog", { name: "Pick a destination" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByRole("heading", { name: "Pick a destination" })).toBeInTheDocument();
    // Folders from the root level are listed; files are not.
    expect(screen.getByRole("button", { name: "Photos" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "docs" })).toBeInTheDocument();
    expect(screen.queryByText("readme.txt")).not.toBeInTheDocument();
    // Only the root level was fetched.
    expect(client.listFolder).toHaveBeenCalledTimes(1);
    expect(client.listFolder).toHaveBeenCalledWith("/");
  });

  it("loads each level lazily, one at a time, when expanded", async () => {
    const user = userEvent.setup();
    const client = treeClient();
    renderPicker(client);
    await screen.findByRole("button", { name: "Photos" });

    expect(client.listFolder).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Expand Photos" }));
    expect(await screen.findByRole("button", { name: "nested" })).toBeInTheDocument();
    expect(client.listFolder).toHaveBeenCalledTimes(2);
    expect(client.listFolder).toHaveBeenLastCalledWith("/Photos");

    // Collapsing and re-expanding reuses the loaded level, no refetch.
    await user.click(screen.getByRole("button", { name: "Collapse Photos" }));
    await user.click(screen.getByRole("button", { name: "Expand Photos" }));
    expect(client.listFolder).toHaveBeenCalledTimes(2);
  });

  it("shows a loading state while a level is being fetched", async () => {
    let resolveListing;
    const client = {
      listFolder: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveListing = resolve;
          }),
      ),
    };
    renderPicker(client);
    expect(await screen.findByText(/loading folders/i)).toBeInTheDocument();
    resolveListing([]);
    await waitFor(() => expect(screen.queryByText(/loading folders/i)).not.toBeInTheDocument());
  });

  it("shows an error with a Retry for a failed level and recovers on retry", async () => {
    const user = userEvent.setup();
    let failFirst = true;
    const client = {
      listFolder: vi.fn(async () => {
        if (failFirst) {
          failFirst = false;
          throw new Error("boom (503)");
        }
        return TREE["/"];
      }),
    };
    renderPicker(client);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/boom \(503\)/);
    await user.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByRole("button", { name: "Photos" })).toBeInTheDocument();
  });

  it("shows an empty notice for a level with no subfolders", async () => {
    const user = userEvent.setup();
    const client = treeClient();
    renderPicker(client);
    await screen.findByRole("button", { name: "docs" });
    await user.click(screen.getByRole("button", { name: "Expand docs" }));
    expect(await screen.findByText(/no subfolders/i)).toBeInTheDocument();
  });

  it("confirms the selected folder with the configured confirm label", async () => {
    const user = userEvent.setup();
    const client = treeClient();
    const { onConfirm } = renderPicker(client);
    await screen.findByRole("button", { name: "Photos" });

    await user.click(screen.getByRole("button", { name: "Photos" }));
    await user.click(screen.getByRole("button", { name: CONFIRM_LABEL }));
    expect(onConfirm).toHaveBeenCalledWith({ path: "/Photos", name: "Photos" });
  });

  it("confirms the initial folder when nothing else is selected", async () => {
    const user = userEvent.setup();
    const client = treeClient();
    const { onConfirm } = renderPicker(client);

    await user.click(screen.getByRole("button", { name: CONFIRM_LABEL }));
    expect(onConfirm).toHaveBeenCalledWith({ path: "/", name: "/" });
  });

  it("dismisses with Escape without confirming", async () => {
    const user = userEvent.setup();
    const client = treeClient();
    const { onConfirm, onCancel } = renderPicker(client);
    await screen.findByRole("button", { name: "Photos" });

    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("dismisses with the Cancel button without confirming", async () => {
    const user = userEvent.setup();
    const client = treeClient();
    const { onConfirm, onCancel } = renderPicker(client);

    await user.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("navigates with arrow keys and confirms with Enter", async () => {
    const user = userEvent.setup();
    const client = treeClient();
    const { onConfirm } = renderPicker(client);
    await screen.findByRole("button", { name: "Photos" });

    // Arrows move through the folder rows (wrapping is not asserted —
    // only that focus travels downward and back up).
    await user.keyboard("{ArrowDown}"); // → Photos
    expect(screen.getByRole("button", { name: "Photos" })).toHaveFocus();
    await user.keyboard("{ArrowDown}"); // → docs
    expect(screen.getByRole("button", { name: "docs" })).toHaveFocus();
    await user.keyboard("{ArrowUp}"); // → Photos
    expect(screen.getByRole("button", { name: "Photos" })).toHaveFocus();

    // A single Enter confirms the focused folder immediately.
    await user.keyboard("{Enter}");
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith({ path: "/Photos", name: "Photos" });
  });

  it("offers no folder-creation affordance", async () => {
    const client = treeClient();
    renderPicker(client);
    await screen.findByRole("button", { name: "Photos" });
    expect(screen.queryByRole("button", { name: /create|new folder/i })).not.toBeInTheDocument();
  });
});
