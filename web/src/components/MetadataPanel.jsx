// Metadata Panel (issue #20, terms: see ../GLOSSARY.md): the
// toggleable, on-demand display of an Asset's recorded facts — date
// taken (source labeled), coordinates + map link for Photos, duration
// and resolution for Videos.
//
// The image stays the star: the Sort screen mounts this panel only
// while the user has toggled it open. Nothing here can block sorting:
// a failed or absent field simply doesn't render (the loader never
// throws — lib/metadata.js), and every Asset still gets the file date
// from the listing at minimum.

import { useEffect, useState } from "react";
import {
  resolveDateTaken,
  formatCoordinates,
  formatDuration,
  mapLinkFor,
} from "../lib/metadata.js";

/**
 * @param {Object} props
 * @param {Object} props.asset  The listing entry (lastModified fallback).
 * @param {(asset: Object) => Promise<Object|null>} props.loadMetadata
 *   The metadata loader (lib/metadata.js); never rejects by contract —
 *   a rejection is still treated as "no metadata", never an error.
 */
export default function MetadataPanel({ asset, loadMetadata }) {
  // undefined = loading, null = unavailable, object = recorded facts.
  const [meta, setMeta] = useState(undefined);

  useEffect(() => {
    let active = true;
    setMeta(undefined);
    loadMetadata(asset).then(
      (loaded) => {
        if (active) setMeta(loaded);
      },
      // The loader's contract is never-throw; guard anyway so a broken
      // stand-in degrades the same way.
      () => {
        if (active) setMeta(null);
      },
    );
    return () => {
      active = false;
    };
  }, [asset.path, asset.etag, loadMetadata]);

  const gps = meta?.gps;
  const coordinates = formatCoordinates(gps);
  const mapLink = mapLinkFor(gps);
  const duration = formatDuration(meta?.duration);
  const resolution =
    meta?.width != null && meta?.height != null
      ? `${meta.width} × ${meta.height}`
      : null;
  // "Something for every Asset" (spec): when no recorded fact survived
  // parsing, say so plainly — the fallback date above still shows. Only
  // once the Asset's metadata has actually resolved (undefined = the
  // fetch is still in flight); loading never flashes the note.
  const empty =
    meta !== undefined &&
    (meta == null || !(meta.dateTaken || gps || meta.duration != null || resolution));

  return (
    <section
      aria-label="Metadata panel"
      className="flex flex-col gap-1 border border-border bg-bg-raised p-3 text-fg-muted"
    >
      {meta === undefined && <p className="text-fg-muted">Loading metadata…</p>}
      {meta !== undefined && <DateTaken asset={asset} meta={meta} />}
      {coordinates && (
        <p>
          Coordinates: {coordinates}{" "}
          <a href={mapLink} target="_blank" rel="noopener noreferrer">
            Open in a map
          </a>
        </p>
      )}
      {duration && <p>Duration: {duration}</p>}
      {resolution && <p>Resolution: {resolution}</p>}
      {empty && (
        <p role="status" className="text-warning">
          No recorded metadata for this Asset.
        </p>
      )}
    </section>
  );
}

// The date the Asset was taken, labeled with its source (spec: date
// policy) — the recorded capture date when the camera wrote one, the
// Asset's file date (the listing's modification time) otherwise,
// labeled honestly.
function DateTaken({ asset, meta }) {
  const date = resolveDateTaken(meta, asset);
  if (!date) return null;
  return (
    <p>
      Taken: {new Date(date.iso).toLocaleString()}{" "}
      {date.source === "recorded" ? (
        <span className="text-fg-muted">(recorded capture date)</span>
      ) : (
        <span className="text-warning">(file date — copying an Asset rewrites it)</span>
      )}
    </p>
  );
}
