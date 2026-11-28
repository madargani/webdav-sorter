// Destination Folder picker (issue #4, terms: see ../GLOSSARY.md).
//
// Browses the live server tree with lazy PROPFIND: each level's children
// are fetched only when its folder is clicked, one level at a time.
// Destinations must already exist — there is no folder creation here.
//
// Prop contract:
//   client    WebDAVClient (lib/webdav.js) — provides listFolder().
//   recent    Optional Recent Folders, [{path, name, usedAt}], most-recent
//             first (from getRecentFolders). Rendered above the tree when
//             non-empty. Choosing here also emits via onSelect.
//   onSelect  (destination) — the user chose a folder; destination is
//             {path, name}. Choosing does NOT record Recent Folders;
//             only executed Batches do (lib/recent-folders.js).
//   onCancel  () — close without choosing.

import { useEffect, useState } from "react";

export default function FolderPicker({ client, recent = [], onSelect, onCancel }) {
  const [levels, setLevels] = useState({}); // folder path → level state
  const [expanded, setExpanded] = useState(() => new Set(["/"]));

  useEffect(() => {
    loadLevel("/");
    // The client is owned by the parent and is stable for this picker.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadLevel(path) {
    setLevels((prev) => ({ ...prev, [path]: { status: "loading" } }));
    let folders;
    try {
      folders = (await client.listFolder(path)).filter((entry) => entry.isFolder);
    } catch {
      setLevels((prev) => ({ ...prev, [path]: { status: "error" } }));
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

  return (
    <section aria-label="Choose destination folder">
      <h2>Choose a destination folder</h2>
      <button onClick={onCancel}>Cancel</button>
      {recent.length > 0 && (
        <section aria-label="Recent folders">
          <h3>Recent folders</h3>
          <ul>
            {recent.map((folder) => (
              <li key={folder.path}>
                <button onClick={() => onSelect({ path: folder.path, name: folder.name })}>
                  {folder.name}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Level
        path="/"
        levels={levels}
        expanded={expanded}
        onToggle={toggle}
        onRetry={loadLevel}
        onSelect={onSelect}
      />
    </section>
  );
}

// One browsable level: the children of `path`, each row expanding in place.
function Level({ path, levels, expanded, onToggle, onRetry, onSelect }) {
  const level = levels[path];
  if (!level) return null;
  if (level.status === "loading") return <p>Loading folders…</p>;
  if (level.status === "error") {
    return (
      <p role="alert">
        Couldn’t load this folder. <button onClick={() => onRetry(path)}>Retry</button>
      </p>
    );
  }
  if (level.folders.length === 0) return <p>No subfolders.</p>;
  return (
    <ul>
      {level.folders.map((folder) => {
        const isOpen = expanded.has(folder.path);
        return (
          <li key={folder.path}>
            <button aria-expanded={isOpen} onClick={() => onToggle(folder)}>
              <span aria-hidden="true">{isOpen ? "▾" : "▸"}</span> {folder.name}
            </button>
            <button onClick={() => onSelect({ path: folder.path, name: folder.name })}>
              Choose {folder.name}
            </button>
            {isOpen && (
              <Level
                path={folder.path}
                levels={levels}
                expanded={expanded}
                onToggle={onToggle}
                onRetry={onRetry}
                onSelect={onSelect}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
