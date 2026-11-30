// Sort screen (issue #3, terms: see ../GLOSSARY.md): one photo at a time,
// oldest first, until the user is Done.
//
// Prop contract:
//   client       WebDAVClient (lib/webdav.js) — lists the Source Folder.
//   connection   {serverUrl, username, password} — in-memory credentials
//                (never persisted), used for authorized /thumb fetches.
//   sourceFolder {path, name}
//   recent       Optional Recent Folders, most-recent first (from the
//                lib/recent-folders.js store, kept reactive by App).
//                Rendered by the Sort
//                screen as the RecentFolders quick-choose (one-click
//                Destination Folder choices, issue #15).
//                Destination-only — never shown in a Source Folder
//                context.
//   thumbLoaderFactory  Optional createThumbnailLoader stand-in for tests
//                (mirrors App's clientFactory seam); receives the
//                connection's credentials.
//   decisions    All Decisions so far, keyed by photo path. Owned by the
//                parent (App): the screen is controlled and stateless —
//                every change goes through onDecide / onRevoke, which
//                persist to localStorage immediately.
//   droppedCount Resume info: stored Decisions whose files vanished.
//   focusPath    Optional photo path reopened from the Review List: the
//                screen opens positioned on that photo without deleting
//                its Decision (a new Decision there replaces it). Cleared
//                by the parent once the user decides that photo again.
//   onDecide     (path, decision) — decision is {type:"skip"} or
//                {type:"move", destination:{path,name}}. Reached via the
//                Skip button, a leftward swipe on the photo card, or the
//                → key.
//   onRevoke     (path) — Back: delete that photo's Decision, via the
//                Back button or the ← key.
//   onDone       () — Done pressed, or every photo decided (implicit
//                Done). Unseen photos stay undecided = Skip semantics.

import { useEffect, useMemo, useRef, useState } from "react";
import { prepareSortie } from "../lib/assets.js";
import {
  allDecided,
  currentPhoto,
  previousDecidedPhoto,
} from "../lib/sortie-machine.js";
import { createThumbnailLoader } from "../lib/thumbnails.js";
import DirectoryPicker from "../components/DirectoryPicker.jsx";
import RecentFolders from "./RecentFolders.jsx";

// Horizontal pixels the card must travel to count as a swipe (issue #3's
// swipe UI). Below this the drag is treated as no gesture at all.
const SWIPE_THRESHOLD_PX = 50;

export default function SortScreen({
  client,
  connection,
  sourceFolder,
  recent = [],
  decisions = {},
  droppedCount = 0,
  focusPath = null,
  onDecide,
  onRevoke,
  onDone,
  thumbLoaderFactory = createThumbnailLoader,
}) {
  const [photos, setPhotos] = useState(null); // oldest first, photos only
  const [listError, setListError] = useState(false);
  const [picking, setPicking] = useState(false);
  const doneCalled = useRef(false);

  useEffect(() => {
    list();
    // The client and Source Folder are owned by App and stable here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function list() {
    setListError(false);
    try {
      setPhotos(prepareSortie(await client.listFolder(sourceFolder.path)));
    } catch {
      setPhotos(null);
      setListError(true);
    }
  }

  const loadThumbnail = useMemo(
    () => (connection ? thumbLoaderFactory(connection) : null),
    [connection, thumbLoaderFactory],
  );

  const focusedPhoto = focusPath && photos ? photos.find((p) => p.path === focusPath) : null;
  // A reopened photo is shown even though it is already decided; without a
  // focus (or once it vanishes from the listing) the queue resumes at the
  // first undecided photo.
  const photo = focusedPhoto ?? (photos ? currentPhoto(photos, decisions) : null);
  // Back from a reopened row revokes the decided photo *before* it
  // (Q25); the reopened photo's own Decision is never revoked on open.
  const backTarget = focusedPhoto
    ? nearestDecidedBefore(photos, decisions, focusedPhoto)
    : photos
      ? previousDecidedPhoto(photos, decisions)
      : null;

  // Deciding the last photo is an implicit Done; no card remains. A
  // reopened photo is exempt until the user has decided it again —
  // otherwise an all-decided Sortie would bounce straight back to Review.
  useEffect(() => {
    if (!doneCalled.current && !focusedPhoto && photos && allDecided(photos, decisions)) {
      doneCalled.current = true;
      onDone();
    }
  }, [photos, decisions, onDone, focusedPhoto]);

  // Keyboard complements the buttons (issue #3): → is Skip, ← is Back.
  // The reducer stays the seam — both go through onDecide / onRevoke.
  useEffect(() => {
    if (!photo || picking) return undefined;
    function onKeyDown(event) {
      if (event.key === "ArrowRight") {
        event.preventDefault();
        onDecide(photo.path, { type: "skip" });
      } else if (event.key === "ArrowLeft" && backTarget) {
        event.preventDefault();
        onRevoke(backTarget.path);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [photo, backTarget, picking, onDecide, onRevoke]);

  // Terminal chrome (spec #10, ticket #16): the same boxy monospace
  // vocabulary as Review/Execute/Complete — bg-bg-raised bordered panels,
  // fg-bright titles, fg-muted chrome text, warning for the no-preview
  // state, and primary reserved for the screen's terminal action (Done).
  if (listError) {
    return (
      <section className="mx-auto flex w-full max-w-md flex-col gap-4">
        <h2 className="text-lg text-fg-bright">Sorting {sourceFolder.path}</h2>
        <p role="alert" className="border border-danger bg-bg-raised p-3 text-danger">
          Couldn’t list {sourceFolder.path}.{" "}
          <button onClick={list}>Retry</button>
        </p>
      </section>
    );
  }

  if (!photos) {
    return (
      <section className="mx-auto flex w-full max-w-md flex-col gap-4">
        <h2 className="text-lg text-fg-bright">Sorting {sourceFolder.path}</h2>
        <p className="text-fg-muted">Loading photos…</p>
      </section>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-md flex-col gap-4">
      <header className="border-b border-border pb-2">
        <h2 className="text-base font-bold uppercase tracking-widest text-fg-bright">
          Sorting {sourceFolder.path}
        </h2>
      </header>
      {droppedCount > 0 && (
        <p role="status" className="border border-warning bg-bg-raised p-3 text-warning">
          {droppedCount} saved {droppedCount === 1 ? "Decision was" : "Decisions were"}{" "}
          dropped — {droppedCount === 1 ? "that file is" : "those files are"} no longer in
          the Source Folder.
        </p>
      )}
      {photo ? (
        <>
          <p className="text-fg-muted">
            Photo {photos.indexOf(photo) + 1} of {photos.length}
          </p>
          <PhotoCard
            photo={photo}
            loadThumbnail={loadThumbnail}
            onSwipeLeft={() => onDecide(photo.path, { type: "skip" })}
          />
          {/* Quick-choose (issue #15): one-click Destination Folder Decisions
            * without opening the picker. Destination-only — never rendered in
            * a Source Folder context; every choice refreshes the list
            * (App's handleDecide), so it is already up to date here. */}
          <RecentFolders
            recent={recent}
            onChoose={(destination) => onDecide(photo.path, { type: "move", destination })}
          />
          <footer className="flex flex-wrap gap-2 border-t border-border pt-4">
            <button onClick={() => onRevoke(backTarget.path)} disabled={!backTarget}>
              Back
            </button>
            <button
              onClick={() => onDecide(photo.path, { type: "skip" })}
              className="text-accent"
            >
              Skip
            </button>
            <button onClick={() => setPicking(true)}>Choose destination folder…</button>
            <button
              onClick={onDone}
              className="ml-auto px-4 py-2 uppercase tracking-widest bg-primary text-primary-fg"
            >
              Done
            </button>
          </footer>
        </>
      ) : (
        <>
          <p className="border border-border bg-bg-raised p-4 text-fg-muted">
            No photos to sort.
          </p>
          <footer className="border-t border-border pt-4">
            <button
              onClick={onDone}
              className="px-4 py-2 uppercase tracking-widest bg-primary text-primary-fg"
            >
              Done
            </button>
          </footer>
        </>
      )}
      {/* Destination flavor of the shared DirectoryPicker modal (ticket
        * #13). It overlays the screen, so the RecentFolders quick-choose
        * above stays mounted underneath — merely covered, not removed. */}
      {picking && photo && (
        <DirectoryPicker
          client={client}
          title="Choose the Destination Folder"
          confirmLabel="Set Destination Folder"
          onConfirm={(destination) => {
            setPicking(false);
            onDecide(photo.path, { type: "move", destination });
          }}
          onCancel={() => setPicking(false)}
        />
      )}
    </section>
  );
}

// One photo, its thumbnail (or no-preview card with filename and size).
// The object URL is released whenever the photo changes or unmounts.
// A horizontal drag on the card is the swipe UI (issue #3): a leftward
// swipe past SWIPE_THRESHOLD_PX records a Skip via onSwipeLeft.
function PhotoCard({ photo, loadThumbnail, onSwipeLeft = () => {} }) {
  // undefined = loading, null = no preview, string = object URL
  const [thumbUrl, setThumbUrl] = useState(undefined);
  const swipeStart = useRef(null);

  useEffect(() => {
    let active = true;
    let created = null;
    setThumbUrl(undefined);
    loadThumbnail(photo).then((url) => {
      if (!active) {
        if (url) URL.revokeObjectURL(url); // arrived after unmount/switch
        return;
      }
      created = url;
      setThumbUrl(url);
    });
    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [photo.path, photo.etag, loadThumbnail]);

  return (
    <section
      aria-label={`Photo ${photo.name}`}
      className="touch-pan-y flex flex-col gap-2 border border-border bg-bg-raised p-4"
      onPointerDown={(event) => {
        swipeStart.current = event.clientX;
      }}
      onPointerUp={(event) => {
        if (swipeStart.current == null) return;
        const dx = event.clientX - swipeStart.current;
        swipeStart.current = null;
        if (dx <= -SWIPE_THRESHOLD_PX) onSwipeLeft();
      }}
      onPointerCancel={() => {
        swipeStart.current = null;
      }}
    >
      {thumbUrl === undefined && <p className="text-fg-muted">Loading preview…</p>}
      {thumbUrl === null && (
        <p role="status" className="text-warning">
          No preview available.
        </p>
      )}
      {typeof thumbUrl === "string" && (
        <img
          src={thumbUrl}
          alt={photo.name}
          className="max-w-full self-start border border-border-strong"
          onError={() => {
            URL.revokeObjectURL(thumbUrl);
            setThumbUrl(null);
          }}
        />
      )}
      <h3 className="break-all text-fg-bright">{photo.name}</h3>
      <p className="text-fg-muted">{formatBytes(photo.size)}</p>
    </section>
  );
}

// The decided photo closest before `photo` in queue order, for Back from
// a reopened row. Null when nothing before it is decided (Back disabled).
function nearestDecidedBefore(photos, decisions, photo) {
  for (let i = photos.indexOf(photo) - 1; i >= 0; i -= 1) {
    if (decisions[photos[i].path]) return photos[i];
  }
  return null;
}

function formatBytes(size) {
  if (typeof size !== "number" || !Number.isFinite(size)) return "unknown size";
  if (size < 1024) return `${size} B`;
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let value = size;
  let unit = -1;
  do {
    value /= 1024;
    unit += 1;
  } while (value >= 1024 && unit < units.length - 1);
  return `${value.toFixed(1)} ${units[unit]}`;
}
