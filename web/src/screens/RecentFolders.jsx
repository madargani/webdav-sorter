// Recent Folders quick-choose (issue #15, terms: see ../GLOSSARY.md).
//
// The Destination Folders most recently targeted by a confirmed Batch
// (lib/recent-folders.js), offered on the Sort screen as one-click
// assign targets: clicking one hands the Destination Folder to the
// caller, which records the photo's Decision without opening the
// DirectoryPicker.
//
// Destination-only: this component is rendered solely in the Sort
// screen's destination context, never where a Source Folder is chosen.
//
// Prop contract:
//   recent    Recent Folders, [{path, name, usedAt}], most-recent first
//             (from getRecentFolders). Read-only: choosing here never
//             refreshes the list — only a confirmed Batch does
//             (lib/recent-folders.js).
//   onChoose  (destination) — the user picked a quick-choose folder;
//             destination is {path, name}. The caller records the
//             Decision.

export default function RecentFolders({ recent = [], onChoose }) {
  if (recent.length === 0) return null;
  return (
    <section aria-label="Recent folders" className="border border-border bg-bg-raised p-3">
      <h3 className="text-xs uppercase tracking-widest text-fg-muted">Recent folders</h3>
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
    </section>
  );
}
