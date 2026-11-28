// DirectoryPicker: the unified browse-only folder picker modal
// (ticket #12, terms: see ../GLOSSARY.md).
//
// A modal dialog over a dimmed overlay that browses the live server tree
// with lazy PROPFIND: each level's children are fetched only when its
// folder is expanded, one level at a time. Folders must already exist —
// there is no folder-creation affordance here.
//
// Shared by every phase that picks a folder: Connect uses it for the
// Source Folder, Sort uses it for the Destination Folder (ticket #13).
// The title and confirm label are configured per use.
//
// Styling uses only the 16 semantic color slots (see index.css).
//
// Prop contract:
//   client       WebDAVClient (lib/webdav.js) — provides listFolder().
//   title        Heading text, e.g. "Choose the Source Folder".
//   confirmLabel Label for the confirm button, flavored per use
//                (e.g. "Set Source Folder", "Set Destination Folder").
//   initialFolder Optional {path, name} preselected when the picker
//                opens. Defaults to the server root.
//   onConfirm    (folder) — the user confirmed; folder is {path, name}.
//   onCancel     () — dismissed without confirming (Escape or Cancel).

import { useEffect, useRef, useState } from "react";

export default function DirectoryPicker({
  client,
  title = "Browse folders",
  confirmLabel = "Confirm",
  initialFolder = { path: "/", name: "/" },
  onConfirm,
  onCancel,
}) {
  const [levels, setLevels] = useState({}); // folder path → level state
  const [expanded, setExpanded] = useState(() => new Set(["/"]));
  const [selected, setSelected] = useState(initialFolder);
  const dialogRef = useRef(null);

  useEffect(() => {
    // Focus the dialog itself so Escape works before any row is focused.
    dialogRef.current?.focus();
    loadLevel("/");
    // The client is owned by the parent and is stable for this picker.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadLevel(path) {
    setLevels((prev) => ({ ...prev, [path]: { status: "loading" } }));
    let folders;
    try {
      folders = (await client.listFolder(path)).filter((entry) => entry.isFolder);
    } catch (error) {
      setLevels((prev) => ({
        ...prev,
        [path]: { status: "error", message: error?.message ?? "Unexpected error." },
      }));
      return;
    }
    setLevels((prev) => ({ ...prev, [path]: { status: "ready", folders } }));
  }

  function toggle(folder) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(folder.path)) {
        next.delete(folder.path);
      } else {
        next.add(folder.path);
        if (!levels[folder.path]) loadLevel(folder.path);
      }
      return next;
    });
  }

  // Escape dismisses; ArrowDown/ArrowUp move focus through the folder
  // rows. Enter on a focused row confirms that folder immediately
  // (handled in the row itself); a click only selects.
  function onKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = dialogRef.current.querySelectorAll("button[data-folder-row]");
    if (rows.length === 0) return;
    event.preventDefault();
    const currentIndex = Array.prototype.indexOf.call(rows, document.activeElement);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const nextIndex = (currentIndex + delta + rows.length) % rows.length;
    rows[nextIndex].focus();
  }

  function selectFolder(folder) {
    setSelected({ path: folder.path, name: folder.name });
  }

  // A single Enter on a focused row confirms that folder outright — no
  // select-then-confirm two-step.
  function confirmFolder(folder) {
    onConfirm({ path: folder.path, name: folder.name });
  }

  return (
    <div className="fixed inset-0 z-10 flex items-center justify-center bg-overlay p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-auto border border-border-strong bg-bg-raised p-4"
      >
        <h2 className="text-fg-bright">{title}</h2>
        <p className="text-fg-muted">
          Selected: <span className="text-fg-bright">{selected ? selected.path : "—"}</span>
        </p>
        <div className="min-h-16 overflow-auto border border-border bg-bg p-2">
          <Level
            path="/"
            levels={levels}
            expanded={expanded}
            selected={selected}
            onToggle={toggle}
            onRetry={loadLevel}
            onSelect={selectFolder}
            onConfirmFolder={confirmFolder}
          />
        </div>
        <div className="mt-3 flex justify-end gap-2">
          <button onClick={onCancel}>Cancel</button>
          <button
            disabled={!selected}
            className="border-primary bg-primary text-primary-fg"
            onClick={() => onConfirm(selected)}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// One browsable level: the children of `path`, each row expanding in place.
// Nested levels indent one step per depth with a left rail border, so
// the hierarchy is visually obvious.
function Level({ path, depth = 0, levels, expanded, selected, onToggle, onRetry, onSelect, onConfirmFolder }) {
  const level = levels[path];
  if (!level) return null;
  if (level.status === "loading") return <p className="text-fg-muted">Loading folders…</p>;
  if (level.status === "error") {
    return (
      <p role="alert" className="text-danger">
        Couldn’t load this folder ({level.message}).{" "}
        <button onClick={() => onRetry(path)}>Retry</button>
      </p>
    );
  }
  if (level.folders.length === 0) return <p className="text-fg-muted">No subfolders.</p>;
  return (
    <ul className={depth > 0 ? "ml-5 border-l border-border pl-2" : undefined}>
      {level.folders.map((folder) => {
        const isOpen = expanded.has(folder.path);
        const isSelected = selected?.path === folder.path;
        return (
          <li key={folder.path} className="my-0.5">
            <button
              data-folder-row
              aria-current={isSelected ? "true" : undefined}
              onClick={() => onSelect(folder)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                onConfirmFolder(folder);
              }}
              className={
                isSelected ? "border-border-strong bg-primary text-primary-fg" : "bg-transparent"
              }
            >
              {folder.name}
            </button>{" "}
            <button
              aria-expanded={isOpen}
              aria-label={(isOpen ? "Collapse " : "Expand ") + folder.name}
              onClick={() => onToggle(folder)}
              className="bg-transparent"
            >
              <span aria-hidden="true">{isOpen ? "▾" : "▸"}</span>
            </button>
            {isOpen && (
              <Level
                path={folder.path}
                depth={depth + 1}
                levels={levels}
                expanded={expanded}
                selected={selected}
                onToggle={onToggle}
                onRetry={onRetry}
                onSelect={onSelect}
                onConfirmFolder={onConfirmFolder}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
