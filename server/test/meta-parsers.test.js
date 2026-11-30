// Metadata parsers (issue #20): the real photo parser reads recorded facts
// out of EXIF — best-effort, including TIFF-based RAW containers sharp
// cannot open. The tests build minimal EXIF buffers by hand (independent
// source of truth: the EXIF/TIFF spec's tag layout, not our own writer).
//
// The ffprobe video parser is tested through an injected runner: no real
// binaries in CI (spec: Testing Decisions).

import { test } from "node:test";
import assert from "node:assert/strict";

import { createSharpPhotoMetaParser, createFfprobeVideoMetaParser } from "../src/meta-parsers.js";

// --- Hand-built little-endian TIFF fixtures --------------------------------
//
// Layout: header(8) | IFD0 | ExifIFD? | GPSIFD? | data pool.
// Entries are 12 bytes: tag(2) type(2) count(4) value-or-offset(4), where
// count is in units of the entry's type; payloads larger than 4 bytes
// live in the pool, addressed from the start of the TIFF header.

const ASCII = 2;
const LONG = 4;
const RATIONAL = 10;
const TYPE_SIZES = { [ASCII]: 1, [LONG]: 4, [RATIONAL]: 8 };

function u16(v) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v, 0);
  return b;
}
function u32(v) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v, 0);
  return b;
}
function ascii(text) {
  return Buffer.from(`${text}\0`, "latin1");
}
function gpsRational([d, m, s]) {
  return Buffer.concat(
    [d, m, s].flatMap((v) => {
      const b = Buffer.alloc(8);
      b.writeUInt32LE(Math.round(v * 100), 0);
      b.writeUInt32LE(100, 4);
      return [b];
    }),
  );
}

/** [tag, type, count, payload] — payload must be count × type size. */
function tiff({ ifd0Entries = [], exifEntries = [], gpsEntries = [] }) {
  const headerSize = 8;
  const ifdSize = (n) => 2 + n * 12 + 4;
  const ifd0Count =
    ifd0Entries.length + (exifEntries.length ? 1 : 0) + (gpsEntries.length ? 1 : 0);
  const exifAt = exifEntries.length ? headerSize + ifdSize(ifd0Count) : 0;
  const gpsAt = gpsEntries.length ? exifAt + ifdSize(exifEntries.length) : 0;
  // The data pool starts after the last IFD section.
  const poolAt = gpsEntries.length
    ? gpsAt + ifdSize(gpsEntries.length)
    : exifEntries.length
      ? exifAt + ifdSize(exifEntries.length)
      : headerSize + ifdSize(ifd0Count);

  const poolCursor = { value: poolAt };
  const pool = [];

  function entry([tag, type, count, payload]) {
    const e = Buffer.alloc(12);
    e.writeUInt16LE(tag, 0);
    e.writeUInt16LE(type, 2);
    e.writeUInt32LE(count, 4);
    if (payload.length <= 4) {
      payload.copy(e, 8);
    } else {
      e.writeUInt32LE(poolCursor.value, 8);
      pool.push([poolCursor.value, payload]);
      poolCursor.value += payload.length;
    }
    return e;
  }

  const ifd0 = ifd0Entries.map(entry);
  if (exifEntries.length) {
    const p = Buffer.alloc(12);
    p.writeUInt16LE(0x8769, 0);
    p.writeUInt16LE(LONG, 2);
    p.writeUInt32LE(1, 4);
    p.writeUInt32LE(exifAt, 8);
    ifd0.push(p);
  }
  if (gpsEntries.length) {
    const p = Buffer.alloc(12);
    p.writeUInt16LE(0x8825, 0);
    p.writeUInt16LE(LONG, 2);
    p.writeUInt32LE(1, 4);
    p.writeUInt32LE(gpsAt, 8);
    ifd0.push(p);
  }

  const exif = exifEntries.map(entry);
  const gps = gpsEntries.map(entry);

  const ifd = (entries) => Buffer.concat([u16(entries.length), ...entries, u32(0)]);

  const dataPool = Buffer.alloc(Math.max(poolCursor.value - poolAt, 1));
  for (const [at, payload] of pool) payload.copy(dataPool, at - poolAt);

  return Buffer.concat([
    Buffer.concat([Buffer.from("II"), u16(0x2a), u32(8)]),
    ifd(ifd0),
    ...(exifEntries.length ? [ifd(exif)] : []),
    ...(gpsEntries.length ? [ifd(gps)] : []),
    dataPool,
  ]);
}

const DATE_TIME_ORIGINAL = [0x9003, ASCII, 20, ascii("2026:01:01 10:00:00")];

/** GPS 48°30'18"N, 2°12'36"E — decimal degrees 48.505 and 2.21 exactly,
 * so the assertion's expected values are a worked example, not a
 * re-computation. */
const GPS_ENTRIES = [
  [0x0001, ASCII, 2, ascii("N")],
  [0x0002, RATIONAL, 3, gpsRational([48, 30, 18])],
  [0x0003, ASCII, 2, ascii("E")],
  [0x0004, RATIONAL, 3, gpsRational([2, 12, 36])],
];

test("photo parser reads DateTimeOriginal and GPS out of a TIFF-based EXIF block", async () => {
  const buffer = tiff({ exifEntries: [DATE_TIME_ORIGINAL], gpsEntries: GPS_ENTRIES });
  const parse = createSharpPhotoMetaParser({ sharpImpl: failingSharp });

  assert.deepEqual(await parse({ buffer }), {
    dateTaken: "2026-01-01T10:00:00.000Z",
    gps: { latitude: 48.505, longitude: 2.21 },
  });
});

test("photo parser negates coordinates for the southern/western hemispheres", async () => {
  const southWest = GPS_ENTRIES.map(([tag, type, count, payload], i) =>
    i === 0 ? [tag, type, count, ascii("S")]
    : i === 2 ? [tag, type, count, ascii("W")]
    : [tag, type, count, payload],
  );
  const buffer = tiff({ exifEntries: [DATE_TIME_ORIGINAL], gpsEntries: southWest });
  const parse = createSharpPhotoMetaParser({ sharpImpl: failingSharp });

  const meta = await parse({ buffer });
  assert.equal(meta.gps.latitude, -48.505);
  assert.equal(meta.gps.longitude, -2.21);
});

test("photo parser answers absent fields, never an error, for unreadable input", async () => {
  const parse = createSharpPhotoMetaParser({ sharpImpl: failingSharp });

  assert.equal(await parse({ buffer: Buffer.from("not an image at all") }), null);
  assert.deepEqual(await parse({ buffer: tiff({}) }), {});
});

test("photo parser prefers the recorded capture date over the IFD0 file date", async () => {
  const fileDate = [0x0132, ASCII, 20, ascii("2025:12:31 23:59:59")];
  const buffer = tiff({ ifd0Entries: [fileDate], exifEntries: [DATE_TIME_ORIGINAL] });
  const parse = createSharpPhotoMetaParser({ sharpImpl: failingSharp });

  assert.equal((await parse({ buffer })).dateTaken, "2026-01-01T10:00:00.000Z");
});

test("photo parser falls back to the IFD0 DateTime when no capture date exists", async () => {
  const fileDate = [0x0132, ASCII, 20, ascii("2025:12:31 23:59:59")];
  const buffer = tiff({ ifd0Entries: [fileDate] });
  const parse = createSharpPhotoMetaParser({ sharpImpl: failingSharp });

  assert.equal((await parse({ buffer })).dateTaken, "2025-12-31T23:59:59.000Z");
});

test("photo parser skips entries whose value field runs past the buffer, never throwing", async () => {
  const parse = createSharpPhotoMetaParser({ sharpImpl: failingSharp });
  // Layout is deterministic: header(8) | IFD0 (1 entry: the ExifIFD
  // pointer, 2+12+4) | ExifIFD count(2) + DateTimeOriginal entry(12).
  // The entry starts at offset 28; its value field (offset 36)
  // addresses the 20-byte date in the pool.
  const whole = tiff({ exifEntries: [DATE_TIME_ORIGINAL] });
  assert.equal(whole.readUInt16LE(28), 0x9003);

  // A corrupt file: the value field points past the buffer entirely.
  const pastEnd = Buffer.from(whole);
  pastEnd.writeUInt32LE(pastEnd.length + 64, 36);
  // A truncated file: the value field starts inside the buffer, but the
  // 20-byte payload runs off its end.
  const clipped = Buffer.from(whole);
  clipped.writeUInt32LE(clipped.length - 4, 36);

  assert.deepEqual(await parse({ buffer: pastEnd }), {});
  assert.deepEqual(await parse({ buffer: clipped }), {});
});

/** A sharp stand-in that cannot read anything — forces the direct
 * TIFF-container path (RAW files sharp cannot open). */
function failingSharp() {
  return {
    metadata: async () => {
      throw new Error("unsupported format");
    },
  };
}

// --- ffprobe video parser ---------------------------------------------------

test("video parser reports duration, resolution and the recorded creation time", async () => {
  const parse = createFfprobeVideoMetaParser({
    run: async () => ({
      stdout: JSON.stringify({
        streams: [{ codec_type: "audio" }, { codec_type: "video", width: 1920, height: 1080 }],
        format: {
          duration: "12.500000",
          tags: { creation_time: "2026-01-01T10:00:00.000Z" },
        },
      }),
    }),
  });

  assert.deepEqual(await parse({ filePath: "/tmp/clip.mp4" }), {
    duration: 12.5,
    width: 1920,
    height: 1080,
    dateTaken: "2026-01-01T10:00:00.000Z",
  });
});

test("video parser answers null when ffprobe fails, and omits junk fields", async () => {
  const failing = createFfprobeVideoMetaParser({
    run: async () => {
      throw new Error("no such binary");
    },
  });
  assert.equal(await failing({ filePath: "/tmp/clip.mp4" }), null);

  const junk = createFfprobeVideoMetaParser({
    run: async () => ({
      stdout: JSON.stringify({
        streams: [{ codec_type: "video", width: 0, height: 0 }],
        format: { duration: "not-a-number", tags: {} },
      }),
    }),
  });
  assert.deepEqual(await junk({ filePath: "/tmp/clip.mp4" }), {});
});
