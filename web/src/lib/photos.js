// Pure helpers for turning a folder listing into a Sortie's contents
// (see ../../../GLOSSARY.md). No I/O, no dependencies.

// Formats that yield a Thumbnail (the proxy's sharp pipeline, Q18).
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

// RAW is sortable but has no preview (Q18).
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

/** Every file extension that can take part in a Sortie. */
export const PHOTO_EXTENSIONS = new Set([...THUMBNAIL_EXTENSIONS, ...RAW_EXTENSIONS]);

/** True when the Sortie item is a photo we can render a Thumbnail for. */
export function supportsThumbnail(nameOrEntry) {
  const extension = extensionOf(nameOrEntry);
  return THUMBNAIL_EXTENSIONS.has(extension);
}

/** True for photos, including RAW files that render without a preview. */
export function isPhoto(nameOrEntry) {
  return PHOTO_EXTENSIONS.has(extensionOf(nameOrEntry));
}

/** Photos only, in the listing's original order. */
export function filterPhotos(entries) {
  return entries.filter(isPhoto);
}

/**
 * Oldest first (Q20). Returns a new array; entries without a usable
 * last-modified date sort last. Ties keep their incoming order.
 */
export function sortPhotosOldestFirst(entries) {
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

/** A Sortie's contents: photos only, oldest first. */
export function prepareSortie(entries) {
  return sortPhotosOldestFirst(filterPhotos(entries));
}

function extensionOf(nameOrEntry) {
  const name =
    typeof nameOrEntry === "string"
      ? nameOrEntry
      : (nameOrEntry?.name ?? nameOrEntry?.path ?? "");
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
}
