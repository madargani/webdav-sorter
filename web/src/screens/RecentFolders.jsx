// Recent Folders quick-choose (issue #15, terms: see ../GLOSSARY.md).
//
// The Destination Folders most recently chosen as a destination
// (lib/recent-folders.js), offered on the Sort screen as one-click
// Destination Folder choices: clicking one hands the Destination Folder
// to the caller, which records the photo's Decision without opening the
// DirectoryPicker. With no Recent Folders yet, a muted notice stands in
// for the list.
//
// Destination-only: this component is rendered solely in the Sort
// screen's destination context, never where a Source Folder is chosen.
//
// Prop contract:
//   recent    Recent Folders, [{path, name, usedAt}], most-recent first
//             (kept reactive by the caller via App's handleDecide —
//             every choice, here or in the DirectoryPicker, refreshes
//             the list; lib/recent-folders.js).
//   onChoose  (destination) — the user picked a quick-choose folder;
//             destination is {path, name}. The caller records the
//             Decision.

export default function RecentFolders({ recent = [], onChoose }) {
  return (
    <section
      aria-label="Recent Destination Folders"
      className="border border-border bg-bg-raised p-3"
    >
      <h3 className="text-xs uppercase tracking-widest text-fg-muted">
        Recent Destination Folders
      </h3>
      {recent.length === 0 ? (
        <p className="mt-2 text-fg-muted">No recent Destination Folders yet.</p>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-2">
          {recent.map((folder) => (
            <li key={folder.path}>
              <button
                onClick={() => onChoose({ path: folder.path, name: folder.name })}
                className="text-accent"
              >
                {folder.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
