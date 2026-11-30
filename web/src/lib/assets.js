// Pure helpers for turning a folder listing into a Sortie's contents
// (see ../../../GLOSSARY.md). The sortable thing is an Asset — either a
// Photo or a Video (issue #19). No I/O, no dependencies.

// Photo formats that yield a Thumbnail (the proxy's sharp pipeline).
const THUMBNAIL_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".tif",
  ".tiff",
  ".heic",
  ".heif",
]);

// RAW is sortable but has no preview.
const RAW_EXTENSIONS = new Set([
  ".cr2",
  ".cr3",
  ".nef",
  ".arw",
  ".dng",
  ".raf",
  ".orf",
  ".rw2",
  ".pef",
  ".srw",
  ".crw",
  ".mrw",
  ".3fr",
  ".erf",
  ".kdc",
  ".mef",
  ".mos",
  ".nrw",
  ".rwl",
  ".srf",
  ".x3f",
]);

/** Every extension that makes a listing entry a Photo Asset. */
export const PHOTO_EXTENSIONS = new Set([...THUMBNAIL_EXTENSIONS, ...RAW_EXTENSIONS]);

/** Video formats that take part in a Sortie (issue #19). */
export const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"]);

/** Every file extension that can take part in a Sortie. */
export const ASSET_EXTENSIONS = new Set([...PHOTO_EXTENSIONS, ...VIDEO_EXTENSIONS]);

/** True when the Sortie item is an Asset at all — a Photo or a Video. */
export function isAsset(nameOrEntry) {
  return ASSET_EXTENSIONS.has(extensionOf(nameOrEntry));
}

/** True when the Asset is a still image (RAW Photos included). */
export function isPhoto(nameOrEntry) {
  return PHOTO_EXTENSIONS.has(extensionOf(nameOrEntry));
}

/** True when the Asset is a Video — sortable by the same Decisions. */
export function isVideo(nameOrEntry) {
  return VIDEO_EXTENSIONS.has(extensionOf(nameOrEntry));
}

/** True when the Asset is a Photo we can render a Thumbnail for. */
export function supportsThumbnail(nameOrEntry) {
  return THUMBNAIL_EXTENSIONS.has(extensionOf(nameOrEntry));
}

/** True when the Asset is a Video we can extract a Poster Frame for. */
export function supportsPosterFrame(nameOrEntry) {
  return VIDEO_EXTENSIONS.has(extensionOf(nameOrEntry));
}

/** Assets only (Photos and Videos), in the listing's original order. */
export function filterAssets(entries) {
  return entries.filter(isAsset);
}

/**
 * Oldest first. Returns a new array; entries without a usable
 * last-modified date sort last. Ties keep their incoming order.
 */
export function sortAssetsOldestFirst(entries) {
  return entries
    .map((entry, index) => ({
      entry,
      index,
      time: Date.parse(entry?.lastModified ?? ""),
    }))
    .sort((a, b) => {
      const aTime = Number.isNaN(a.time) ? Infinity : a.time;
      const bTime = Number.isNaN(b.time) ? Infinity : b.time;
      return aTime - bTime || a.index - b.index;
    })
    .map(({ entry }) => entry);
}

/** A Sortie's contents: every Asset, oldest first. */
export function prepareSortie(entries) {
  return sortAssetsOldestFirst(filterAssets(entries));
}

function extensionOf(nameOrEntry) {
  const name =
    typeof nameOrEntry === "string"
      ? nameOrEntry
      : (nameOrEntry?.name ?? nameOrEntry?.path ?? "");
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
}
