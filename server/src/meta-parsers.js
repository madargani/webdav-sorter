// Metadata parsers (issue #20, terms: see ../GLOSSARY.md): the real
// extractors behind the proxy's /meta route.
//
// Photos go through the existing image pipeline (sharp/libvips, ADR 0001)
// best-effort — including RAW formats: when sharp cannot open a container,
// a direct TIFF/EXIF parse of the bytes still recovers the recorded facts
// from TIFF-based RAWs (CR2, NEF, DNG, …). Videos are probed with
// ffprobe (the dependency shared with Poster Frames, issue #19).
//
// Failure contract, mirroring the Poster Frame extractor: never throw.
// The parsers answer an object of the fields they found (possibly none)
// or null when the file could not be read at all — the route maps null
// to a non-200, and the panel degrades to absent fields either way.

import sharp from "sharp";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const runCommand = promisify(execFile);

// TIFF/EXIF entry types we read (sizes in bytes).
const TYPE_RATIONAL = 10;
const TYPE_SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

// Tags carrying the facts the Metadata Panel shows.
const TAG_DATETIME = 0x0132; // IFD0: the date tools rewrote ("file date")
const TAG_EXIF_IFD = 0x8769;
const TAG_GPS_IFD = 0x8825;
const TAG_DATETIME_ORIGINAL = 0x9003; // ExifIFD: the recorded capture date
const TAG_GPS_LATITUDE_REF = 0x0001;
const TAG_GPS_LATITUDE = 0x0002;
const TAG_GPS_LONGITUDE_REF = 0x0003;
const TAG_GPS_LONGITUDE = 0x0004;

/**
 * Create the real Photo metadata parser.
 *
 * @param {object} [options]
 * @param {typeof sharp} [options.sharpImpl] Injectable sharp, for tests.
 * @returns {(options: {buffer: Buffer}) => Promise<{dateTaken?: string,
 *   gps?: {latitude: number, longitude: number}}|null>}
 */
export function createSharpPhotoMetaParser({ sharpImpl = sharp } = {}) {
  return async function parsePhotoMeta({ buffer }) {
    // First: the image pipeline (container detection incl. HEIC).
    try {
      const metadata = await sharpImpl(buffer).metadata();
      const exif = metadata?.exif ? Buffer.from(metadata.exif) : null;
      const fields = exif ? parseExifMetadata(exif) : null;
      if (fields) return fields;
    } catch {
      // sharp could not read it — fall through to the direct parse.
    }
    // Second: many RAW containers are TIFF files; parse the bytes as-is.
    return parseExifMetadata(buffer);
  };
}

/**
 * Parse a TIFF/EXIF structure into Metadata Panel fields. Best-effort:
 * null when `bytes` holds no TIFF structure at all, otherwise an object
 * with only the fields that could be read.
 *
 * Accepts a raw TIFF buffer, an APP1 payload with the "Exif\0\0" marker,
 * or a whole JPEG (whose APP1 segment is located first).
 *
 * @param {Buffer} bytes
 * @returns {{dateTaken?: string, gps?: {latitude: number,
 *   longitude: number}}|null}
 */
export function parseExifMetadata(bytes) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? "");
  const view = locateTiffView(buffer);
  if (!view) return null;

  const base = view.offset;
  const read16 = (at) =>
    view.little ? buffer.readUInt16LE(at) : buffer.readUInt16BE(at);
  const read32 = (at) =>
    view.little ? buffer.readUInt32LE(at) : buffer.readUInt32BE(at);
  const ifd = (at) =>
    entriesAt({ ifdAt: at, base, buffer, read16, read32 });

  let dateTaken = null;
  let exifIfd = null;
  let gpsIfd = null;

  for (const entry of ifd(base + read32(base + 4))) {
    if (entry.tag === TAG_DATETIME) dateTaken = parseExifDate(readAscii(entry));
    else if (entry.tag === TAG_EXIF_IFD) exifIfd = entry.valueField;
    else if (entry.tag === TAG_GPS_IFD) gpsIfd = entry.valueField;
  }

  // The recorded capture date wins over the IFD0 file date (spec: date
  // policy) — the panel labels which source produced the shown date.
  if (exifIfd != null) {
    for (const entry of ifd(base + exifIfd)) {
      if (entry.tag === TAG_DATETIME_ORIGINAL) {
        const recorded = parseExifDate(readAscii(entry));
        if (recorded) dateTaken = recorded;
      }
    }
  }

  const gps =
    gpsIfd != null ? parseGpsIfd(base + gpsIfd, ifd, view.little, buffer) : null;

  const fields = {};
  if (dateTaken) fields.dateTaken = dateTaken;
  if (gps) fields.gps = gps;
  return fields;
}

/** The TIFF start inside `buffer` with its endianness, or null when
 * there is none. Handles the "Exif\0\0" APP1 marker and a JPEG's APP1. */
function locateTiffView(buffer) {
  const isTiff = (at) =>
    at >= 0 &&
    at + 8 <= buffer.length &&
    ((buffer[at] === 0x49 && buffer[at + 1] === 0x49 && buffer.readUInt16LE(at + 2) === 0x2a) ||
      (buffer[at] === 0x4d && buffer[at + 1] === 0x4d && buffer.readUInt16BE(at + 2) === 0x2a));

  if (isTiff(0)) return { offset: 0, little: buffer[0] === 0x49 };
  if (buffer.length >= 6 && buffer.toString("latin1", 0, 6) === "Exif\0\0" && isTiff(6)) {
    return { offset: 6, little: buffer[6] === 0x49 };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    // Walk the JPEG segments to the APP1 that carries EXIF.
    let at = 2;
    while (at + 4 <= buffer.length) {
      if (buffer[at] !== 0xff) return null;
      const marker = buffer[at + 1];
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) {
        at += 2; // standalone markers carry no length field
        continue;
      }
      const length = buffer.readUInt16BE(at + 2);
      if (marker === 0xe1 && buffer.toString("latin1", at + 4, at + 10) === "Exif\0\0") {
        const start = at + 10;
        return isTiff(start) ? { offset: start, little: buffer[start] === 0x49 } : null;
      }
      at += 2 + length;
    }
  }
  return null;
}

/** Iterate the 12-byte entries of the IFD at `ifdAt`. Guards against a
 * corrupt entry table: a bad count, size, or out-of-bounds value field
 * just ends the walk. */
function* entriesAt({ ifdAt, base, buffer, read16, read32 }) {
  if (ifdAt < 0 || ifdAt + 2 > buffer.length) return;
  const count = read16(ifdAt);
  let cursor = ifdAt + 2;
  for (let i = 0; i < count && cursor + 12 <= buffer.length; i += 1, cursor += 12) {
    const type = read16(cursor + 2);
    const unitCount = read32(cursor + 4);
    const typeSize = TYPE_SIZES[type];
    if (!typeSize) continue; // unknown type: skip the entry, keep walking
    const byteCount = unitCount * typeSize;
    if (!Number.isSafeInteger(byteCount) || byteCount > buffer.length) continue;
    const valueField = read32(cursor + 8);
    // Bounds check before subarraying: the whole value field must live
    // inside the buffer, not just start inside it (a corrupt offset
    // otherwise yields a clipped payload instead of a skipped entry).
    if (byteCount > 4 && base + valueField + byteCount > buffer.length) continue;
    const payload =
      byteCount <= 4
        ? buffer.subarray(cursor + 8, cursor + 8 + byteCount)
        : buffer.subarray(base + valueField, base + valueField + byteCount);
    yield { tag: read16(cursor), type, unitCount, valueField, payload };
  }
}

/** ASCII payload of an entry (dates and GPS hemisphere refs). */
function readAscii(entry) {
  if (!entry.payload?.length) return null;
  const text = entry.payload.toString("latin1").replace(/\0.*$/s, "");
  return text || null;
}

/** "2026:01:01 10:00:00" → ISO, or null when unparseable. */
export function parseExifDate(text) {
  const match =
    /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(text ?? "").trim());
  if (!match) return null;
  const date = new Date(
    Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +match[6]),
  );
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** The GPS IFD: decimal degrees with the hemisphere applied, or null. */
function parseGpsIfd(at, ifd, little, buffer) {
  let latitudeRef = null;
  let latitude = null;
  let longitudeRef = null;
  let longitude = null;
  for (const entry of ifd(at)) {
    if (entry.tag === TAG_GPS_LATITUDE_REF) latitudeRef = readAscii(entry);
    else if (entry.tag === TAG_GPS_LONGITUDE_REF) longitudeRef = readAscii(entry);
    else if (entry.tag === TAG_GPS_LATITUDE && entry.type === TYPE_RATIONAL && entry.unitCount === 3) {
      latitude = dmsToDegrees(entry.payload, little);
    } else if (entry.tag === TAG_GPS_LONGITUDE && entry.type === TYPE_RATIONAL && entry.unitCount === 3) {
      longitude = dmsToDegrees(entry.payload, little);
    }
  }
  if (latitude == null || longitude == null) return null;
  if (latitudeRef === "S") latitude = -latitude;
  if (longitudeRef === "W") longitude = -longitude;
  // Sanity: reject nonsense a corrupt file might produce.
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90) return null;
  if (!Number.isFinite(longitude) || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

/** degrees/minutes/seconds as RATIONAL[3] → decimal degrees. */
function dmsToDegrees(payload, little) {
  if (!payload || payload.length < 24) return null;
  const read = (at) => {
    const num = little ? payload.readUInt32LE(at) : payload.readUInt32BE(at);
    const den = little ? payload.readUInt32LE(at + 4) : payload.readUInt32BE(at + 4);
    return den === 0 ? NaN : num / den;
  };
  const degrees = read(0);
  const minutes = read(8);
  const seconds = read(16);
  if (![degrees, minutes, seconds].every(Number.isFinite)) return null;
  return degrees + minutes / 60 + seconds / 3600;
}

/**
 * Create the real Video metadata parser.
 *
 * @param {object} [options]
 * @param {string} [options.ffprobePath] Default "ffprobe" (in PATH; the
 *   Docker image installs it, issue #19).
 * @param {(cmd: string, args: string[]) => Promise<{stdout: string}>}
 *   [options.run] Injectable command runner, for tests.
 * @returns {(options: {filePath: string}) => Promise<{duration?: number,
 *   width?: number, height?: number, dateTaken?: string}|null>}
 */
export function createFfprobeVideoMetaParser({
  ffprobePath = "ffprobe",
  run = runCommand,
} = {}) {
  return async function parseVideoMeta({ filePath }) {
    try {
      const probe = await run(ffprobePath, [
        "-v", "error",
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        filePath,
      ]);
      const info = JSON.parse(probe.stdout);
      const fields = {};

      const duration = Number.parseFloat(info?.format?.duration);
      if (Number.isFinite(duration) && duration > 0) fields.duration = duration;

      const video = (info?.streams ?? []).find(
        (stream) => stream.codec_type === "video" &&
          Number.isFinite(stream.width) && stream.width > 0 &&
          Number.isFinite(stream.height) && stream.height > 0,
      );
      if (video) {
        fields.width = video.width;
        fields.height = video.height;
      }

      // Many recorders stamp the container with the capture time.
      const created = Date.parse(info?.format?.tags?.creation_time ?? "");
      if (!Number.isNaN(created)) fields.dateTaken = new Date(created).toISOString();

      return fields;
    } catch (err) {
      console.error("video metadata probe failed:", err);
      return null;
    }
  };
}
