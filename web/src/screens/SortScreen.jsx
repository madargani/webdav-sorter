// Sort screen (issue #3, terms: see ../GLOSSARY.md): one Asset at a time,
// oldest first, until the user is Done. Videos are first-class Assets
// (issue #19): they take the same Decisions as Photos, preview via a
// Poster Frame, and play back in a native <video> element streamed
// through the proxy.
//
// Prop contract:
//   client       WebDAVClient (lib/webdav.js) — lists the Source Folder.
//   connection   {serverUrl, username, password} — in-memory credentials
//                (never persisted), used for authorized /thumb, /poster
//                and /playback requests.
//   sourceFolder {path, name}
//   recent       Optional Recent Folders, most-recent first (from the
//                lib/recent-folders.js store, kept reactive by App).
//                Rendered by the Sort
//                screen as the RecentFolders quick-choose (one-click
//                Destination Folder choices, issue #15).
//                Destination-only — never shown in a Source Folder
//                context.
//   thumbLoaderFactory   Optional createThumbnailLoader stand-in for tests
//                (mirrors App's clientFactory seam); receives the
//                connection's credentials.
//   posterLoaderFactory  Optional createPosterFrameLoader stand-in for
//                tests; receives the connection's credentials.
//   metadataLoaderFactory Optional createMetadataLoader stand-in for
//                tests (issue #20); receives the connection's
//                credentials. The panel itself stays hidden until the
//                user toggles it open.
//   decisions    All Decisions so far, keyed by Asset path. Owned by the
//                parent (App): the screen is controlled and stateless —
//                every change goes through onDecide / onRevoke, which
//                persist to localStorage immediately.
//   droppedCount Resume info: stored Decisions whose files vanished.
//   focusPath    Optional Asset path reopened from the Review List: the
//                screen opens positioned on that Asset without deleting
//                its Decision (a new Decision there replaces it). Cleared
//                by the parent once the user decides that Asset again.
//   onDecide     (path, decision) — decision is {type:"skip"} or
//                {type:"move", destination:{path,name}}. Reached via the
//                Skip button, a leftward swipe on the Asset card, or the
//                → key.
//   onRevoke     (path) — Back: delete that Asset's Decision, via the
//                Back button or the ← key.
//   onDone       () — Done pressed, or every Asset decided (implicit
//                Done). Unseen Assets stay undecided = Skip semantics.

import { useEffect, useMemo, useRef, useState } from "react";
import { isVideo, prepareSortie } from "../lib/assets.js";
import {
  allDecided,
  currentAsset,
  previousDecidedAsset,
} from "../lib/sortie-machine.js";
import { createThumbnailLoader } from "../lib/thumbnails.js";
import { createPosterFrameLoader } from "../lib/poster-frames.js";
import { createMetadataLoader } from "../lib/metadata.js";
import { assetPlaybackUrl } from "../lib/playback.js";
import DirectoryPicker from "../components/DirectoryPicker.jsx";
import MetadataPanel from "../components/MetadataPanel.jsx";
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
  posterLoaderFactory = createPosterFrameLoader,
  metadataLoaderFactory = createMetadataLoader,
}) {
  const [assets, setAssets] = useState(null); // oldest first, every Asset
  const [listError, setListError] = useState(false);
  const [picking, setPicking] = useState(false);
  // The Metadata Panel is hidden until asked for (spec #20: the image
  // stays the star). Purely display state — never blocks a Decision.
  const [metaOpen, setMetaOpen] = useState(false);
  const doneCalled = useRef(false);

  useEffect(() => {
    list();
    // The client and Source Folder are owned by App and stable here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function list() {
    setListError(false);
    try {
      setAssets(prepareSortie(await client.listFolder(sourceFolder.path)));
    } catch {
      setAssets(null);
      setListError(true);
    }
  }

  const loadThumbnail = useMemo(
    () => (connection ? thumbLoaderFactory(connection) : null),
    [connection, thumbLoaderFactory],
  );
  const loadPosterFrame = useMemo(
    () => (connection ? posterLoaderFactory(connection) : null),
    [connection, posterLoaderFactory],
  );
  const loadMetadata = useMemo(
    () => (connection ? metadataLoaderFactory(connection) : null),
    [connection, metadataLoaderFactory],
  );

  const focusedAsset = focusPath && assets ? assets.find((a) => a.path === focusPath) : null;
  // A reopened Asset is shown even though it is already decided; without a
  // focus (or once it vanishes from the listing) the queue resumes at the
  // first undecided Asset.
  const asset = focusedAsset ?? (assets ? currentAsset(assets, decisions) : null);
  // Back from a reopened row revokes the decided Asset *before* it
  // (Q25); the reopened Asset's own Decision is never revoked on open.
  const backTarget = focusedAsset
    ? nearestDecidedBefore(assets, decisions, focusedAsset)
    : assets
      ? previousDecidedAsset(assets, decisions)
      : null;

  // Deciding the last Asset is an implicit Done; no card remains. A
  // reopened Asset is exempt until the user has decided it again —
  // otherwise an all-decided Sortie would bounce straight back to Review.
  useEffect(() => {
    if (!doneCalled.current && !focusedAsset && assets && allDecided(assets, decisions)) {
      doneCalled.current = true;
      onDone();
    }
  }, [assets, decisions, onDone, focusedAsset]);

  // Keyboard complements the buttons (issue #3): → is Skip, ← is Back.
  // The reducer stays the seam — both go through onDecide / onRevoke.
  useEffect(() => {
    if (!asset || picking) return undefined;
    function onKeyDown(event) {
      if (event.key === "ArrowRight") {
        event.preventDefault();
        onDecide(asset.path, { type: "skip" });
      } else if (event.key === "ArrowLeft" && backTarget) {
        event.preventDefault();
        onRevoke(backTarget.path);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [asset, backTarget, picking, onDecide, onRevoke]);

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

  if (!assets) {
    return (
      <section className="mx-auto flex w-full max-w-md flex-col gap-4">
        <h2 className="text-lg text-fg-bright">Sorting {sourceFolder.path}</h2>
        <p className="text-fg-muted">Loading assets…</p>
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
          dropped — {droppedCount === 1 ? "that Asset is" : "those Assets are"} no longer in
          the Source Folder.
        </p>
      )}
      {asset ? (
        <>
          <p className="text-fg-muted">
            Asset {assets.indexOf(asset) + 1} of {assets.length}
          </p>
          <AssetCard
            asset={asset}
            connection={connection}
            loadThumbnail={loadThumbnail}
            loadPosterFrame={loadPosterFrame}
            onSwipeLeft={() => onDecide(asset.path, { type: "skip" })}
          />
          {/* Metadata Panel (issue #20): on demand only. While open it
            * follows the queue; fields that fail to parse don't render,
            * and nothing here can block a Decision. */}
          {metaOpen && (
            <MetadataPanel asset={asset} loadMetadata={loadMetadata} />
          )}
          {/* Quick-choose (issue #15): one-click Destination Folder Decisions
            * without opening the picker. Destination-only — never rendered in
            * a Source Folder context; every choice refreshes the list
            * (App's handleDecide), so it is already up to date here. */}
          <RecentFolders
            recent={recent}
            onChoose={(destination) => onDecide(asset.path, { type: "move", destination })}
          />
          <footer className="flex flex-wrap gap-2 border-t border-border pt-4">
            <button onClick={() => onRevoke(backTarget.path)} disabled={!backTarget}>
              Back
            </button>
            <button
              onClick={() => onDecide(asset.path, { type: "skip" })}
              className="text-accent"
            >
              Skip
            </button>
            <button
              onClick={() => setMetaOpen((open) => !open)}
              aria-pressed={metaOpen}
            >
              Metadata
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
            No assets to sort.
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
      {picking && asset && (
        <DirectoryPicker
          client={client}
          title="Choose the Destination Folder"
          confirmLabel="Set Destination Folder"
          onConfirm={(destination) => {
            setPicking(false);
            onDecide(asset.path, { type: "move", destination });
          }}
          onCancel={() => setPicking(false)}
        />
      )}
    </section>
  );
}

// One Asset: its preview (Thumbnail, Poster Frame, or no-preview card with
// filename and size) and, for a Video, native playback. The object URL is
// released whenever the Asset changes or unmounts. A horizontal drag on
// the card is the swipe UI (issue #3): a leftward swipe past
// SWIPE_THRESHOLD_PX records a Skip via onSwipeLeft.
function AssetCard({ asset, connection, loadThumbnail, loadPosterFrame, onSwipeLeft = () => {} }) {
  const swipeStart = useRef(null);

  return (
    <section
      aria-label={`Asset ${asset.name}`}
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
      {isVideo(asset) ? (
        <VideoPreview
          asset={asset}
          connection={connection}
          loadPosterFrame={loadPosterFrame}
        />
      ) : (
        <PhotoPreview asset={asset} loadThumbnail={loadThumbnail} />
      )}
      <h3 className="break-all text-fg-bright">{asset.name}</h3>
      <p className="text-fg-muted">{formatBytes(asset.size)}</p>
    </section>
  );
}

// A Photo: its Thumbnail (or the no-preview degradation card).
function PhotoPreview({ asset, loadThumbnail }) {
  // undefined = loading, null = no preview, string = object URL
  const [thumbUrl, setThumbUrl] = useState(undefined);

  useEffect(() => {
    let active = true;
    let created = null;
    setThumbUrl(undefined);
    loadThumbnail(asset).then((url) => {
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
  }, [asset.path, asset.etag, loadThumbnail]);

  return (
    <>
      {thumbUrl === undefined && <p className="text-fg-muted">Loading preview…</p>}
      {thumbUrl === null && (
        <p role="status" className="text-warning">
          No preview available.
        </p>
      )}
      {typeof thumbUrl === "string" && (
        <img
          src={thumbUrl}
          alt={asset.name}
          className="max-w-full self-start border border-border-strong"
          onError={() => {
            URL.revokeObjectURL(thumbUrl);
            setThumbUrl(null);
          }}
        />
      )}
    </>
  );
}

// A Video: native playback with the browser's default controls, streamed
// through the proxy (HTTP Range passthrough, so seeking stays instant on
// large clips — issue #19). The Poster Frame — when the clip yields one —
// stands in for a Thumbnail before playback starts. A Video with no
// Poster Frame is still fully sortable and playable: no-preview is a
// degradation, never an error.
function VideoPreview({ asset, connection, loadPosterFrame }) {
  // undefined = loading, null = no poster, string = object URL
  const [posterUrl, setPosterUrl] = useState(undefined);

  useEffect(() => {
    let active = true;
    let created = null;
    setPosterUrl(undefined);
    loadPosterFrame(asset).then((url) => {
      if (!active) {
        if (url) URL.revokeObjectURL(url); // arrived after unmount/switch
        return;
      }
      created = url;
      setPosterUrl(url);
    });
    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [asset.path, asset.etag, loadPosterFrame]);

  return (
    <>
      {posterUrl === undefined && <p className="text-fg-muted">Loading preview…</p>}
      {posterUrl === null && (
        <p role="status" className="text-warning">
          No preview available.
        </p>
      )}
      <video
        controls
        src={connection ? assetPlaybackUrl(connection, asset) : undefined}
        poster={typeof posterUrl === "string" ? posterUrl : undefined}
        className="max-w-full self-start border border-border-strong"
      />
    </>
  );
}

// The decided Asset closest before `asset` in queue order, for Back from
// a reopened row. Null when nothing before it is decided (Back disabled).
function nearestDecidedBefore(assets, decisions, asset) {
  for (let i = assets.indexOf(asset) - 1; i >= 0; i -= 1) {
    if (decisions[assets[i].path]) return assets[i];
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
