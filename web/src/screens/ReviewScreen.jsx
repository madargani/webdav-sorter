// Review List (issue #5, terms: see ../GLOSSARY.md): the read-only
// inventory of Decisions shown before execution. A row's only action
// reopens that Asset in the sorting screen; Decisions are never edited
// in the list itself.
//
// Prop contract:
//   connection   {serverUrl, username, password} — in-memory credentials
//                (never persisted), used for authorized /thumb and
//                /poster fetches.
//   thumbLoaderFactory  Optional createThumbnailLoader stand-in for tests
//                (mirrors App's clientFactory seam); receives the
//                connection's credentials.
//   posterLoaderFactory Optional createPosterFrameLoader stand-in for
//                tests; Videos preview via their Poster Frame (issue #19).
//   decisions    All Decisions so far, keyed by Asset path. Owned by the
//                parent (App): the list is controlled and read-only —
//                every change happens back in the sorting screen.
//   onReopen     (path) — reopen that Asset in the sorting screen without
//                deleting its Decision; a new Decision there replaces it.
//   onConfirm    () — proceed to execution.

import { useEffect, useMemo, useState } from "react";
import { isVideo } from "../lib/assets.js";
import { createThumbnailLoader } from "../lib/thumbnails.js";
import { createPosterFrameLoader } from "../lib/poster-frames.js";

export default function ReviewScreen({
  connection,
  decisions = {},
  onReopen,
  onConfirm,
  thumbLoaderFactory = createThumbnailLoader,
  posterLoaderFactory = createPosterFrameLoader,
}) {
  const loadThumbnail = useMemo(
    () => (connection ? thumbLoaderFactory(connection) : null),
    [connection, thumbLoaderFactory],
  );
  const loadPosterFrame = useMemo(
    () => (connection ? posterLoaderFactory(connection) : null),
    [connection, posterLoaderFactory],
  );

  const rows = Object.entries(decisions);

  return (
    <section className="space-y-4">
      <header className="border-b border-border pb-2">
        <h2 className="text-base font-bold uppercase tracking-widest text-fg-bright">
          Review Decisions
        </h2>
        <p className="text-sm text-fg-muted">
          {rows.length === 0 ? "0 Decisions" : `${rows.length} Decisions`}
        </p>
      </header>
      {rows.length === 0 ? (
        <p className="border border-border bg-bg-raised p-4 text-fg-muted">No Decisions yet.</p>
      ) : (
        <ul className="list-none space-y-2 p-0">
          {rows.map(([path, decision]) => (
            <Row
              key={path}
              path={path}
              decision={decision}
              loadThumbnail={loadThumbnail}
              loadPosterFrame={loadPosterFrame}
              onReopen={onReopen}
            />
          ))}
        </ul>
      )}
      <footer className="border-t border-border pt-4">
        <button
          onClick={onConfirm}
          disabled={rows.length === 0}
          className="px-4 py-2 uppercase tracking-widest bg-primary text-primary-fg"
        >
          Confirm &amp; execute
        </button>
      </footer>
    </section>
  );
}

// One Decision: a small preview (Thumbnail for a Photo, Poster Frame for a
// Video — or the no-preview card), filename, chosen Destination Folder or
// Skip, and the row's single Reopen action. The object URL is released
// when the row unmounts.
function Row({ path, decision, loadThumbnail, loadPosterFrame, onReopen }) {
  const name = path.split("/").filter(Boolean).pop() ?? path;

  // undefined = loading, null = no preview, string = object URL
  const [previewUrl, setPreviewUrl] = useState(undefined);

  useEffect(() => {
    const load = isVideo({ path }) ? loadPosterFrame : loadThumbnail;
    if (!load) {
      setPreviewUrl(null);
      return;
    }
    let active = true;
    let created = null;
    setPreviewUrl(undefined);
    load({ path, name }).then((url) => {
      if (!active) {
        if (url) URL.revokeObjectURL(url); // arrived after unmount
        return;
      }
      created = url;
      setPreviewUrl(url);
    });
    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [path, name, loadThumbnail, loadPosterFrame]);

  return (
    <li className="flex items-center gap-3 border border-border bg-bg-raised p-2">
      {previewUrl === undefined && <span className="text-fg-muted">Loading preview…</span>}
      {previewUrl === null && (
        <span role="status" className="text-warning">
          No preview available.
        </span>
      )}
      {typeof previewUrl === "string" && (
        <img
          src={previewUrl}
          alt={name}
          className="h-16 w-16 shrink-0 border border-border-strong object-cover"
        />
      )}
      <span className="min-w-0 flex-1 truncate text-fg-bright">{name}</span>
      <span className="min-w-0 flex-1 truncate text-accent">
        {decision.type === "move" ? `→ ${decision.destination.name}` : "Skip"}
      </span>
      <button onClick={() => onReopen(path)} className="shrink-0">
        Reopen {name}
      </button>
    </li>
  );
}
