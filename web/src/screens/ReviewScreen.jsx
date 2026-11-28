// Review List (issue #5, terms: see ../GLOSSARY.md): the read-only
// inventory of Decisions shown before execution. A row's only action
// reopens that photo in the sorting screen; Decisions are never edited
// in the list itself.
//
// Prop contract:
//   connection   {serverUrl, username, password} — in-memory credentials
//                (never persisted), used for authorized /thumb fetches.
//   thumbLoaderFactory  Optional createThumbnailLoader stand-in for tests
//                (mirrors App's clientFactory seam); receives the
//                connection's credentials.
//   decisions    All Decisions so far, keyed by photo path. Owned by the
//                parent (App): the list is controlled and read-only —
//                every change happens back in the sorting screen.
//   onReopen     (path) — reopen that photo in the sorting screen without
//                deleting its Decision; a new Decision there replaces it.
//   onConfirm    () — proceed to execution.

import { useEffect, useMemo, useState } from "react";
import { createThumbnailLoader } from "../lib/thumbnails.js";

export default function ReviewScreen({
  connection,
  decisions = {},
  onReopen,
  onConfirm,
  thumbLoaderFactory = createThumbnailLoader,
}) {
  const loadThumbnail = useMemo(
    () => (connection ? thumbLoaderFactory(connection) : null),
    [connection, thumbLoaderFactory],
  );

  const rows = Object.entries(decisions);

  return (
    <section>
      <h2>Review Decisions</h2>
      {rows.length === 0 ? (
        <p>No Decisions yet.</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0 }}>
          {rows.map(([path, decision]) => (
            <Row
              key={path}
              path={path}
              decision={decision}
              loadThumbnail={loadThumbnail}
              onReopen={onReopen}
            />
          ))}
        </ul>
      )}
      <p>
        <button onClick={onConfirm} disabled={rows.length === 0}>
          Confirm &amp; execute
        </button>
      </p>
    </section>
  );
}

// One Decision: small thumbnail (or no-preview card), filename, chosen
// Destination Folder or Skip, and the row's single Reopen action. The
// object URL is released when the row unmounts.
function Row({ path, decision, loadThumbnail, onReopen }) {
  const name = path.split("/").filter(Boolean).pop() ?? path;

  // undefined = loading, null = no preview, string = object URL
  const [thumbUrl, setThumbUrl] = useState(undefined);

  useEffect(() => {
    if (!loadThumbnail) {
      setThumbUrl(null);
      return;
    }
    let active = true;
    let created = null;
    setThumbUrl(undefined);
    loadThumbnail({ path, name }).then((url) => {
      if (!active) {
        if (url) URL.revokeObjectURL(url); // arrived after unmount
        return;
      }
      created = url;
      setThumbUrl(url);
    });
    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [path, name, loadThumbnail]);

  return (
    <li
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.75rem",
        border: "1px solid #ccc",
        padding: "0.5rem",
      }}
    >
      {thumbUrl === undefined && <span>Loading preview…</span>}
      {thumbUrl === null && <span role="status">No preview available.</span>}
      {typeof thumbUrl === "string" && (
        <img src={thumbUrl} alt={name} style={{ width: 64, height: 64, objectFit: "cover" }} />
      )}
      <span>{name}</span>
      <span>{decision.type === "move" ? `→ ${decision.destination.name}` : "Skip"}</span>
      <button onClick={() => onReopen(path)}>Reopen {name}</button>
    </li>
  );
}
