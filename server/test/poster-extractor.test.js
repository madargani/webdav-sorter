// Poster Frame extractor tests (issue #19). The extractor's pure logic —
// where in the clip the frame is sampled from, and how ffprobe's output
// is read — is tested directly; the ffmpeg invocation is exercised with
// an injected command runner (no real binaries in CI, spec: Testing
// Decisions). A real-ffmpeg smoke test runs only in the Docker/dev
// environment.

import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFile, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  createFfmpegPosterExtractor,
  parseFfprobeDuration,
  posterSeekSeconds,
  POSTER_SEEK_FRACTION,
  POSTER_SEEK_CAP_SECONDS,
} from "../src/poster-extractor.js";

test("posterSeekSeconds samples ~10% of the duration, capped a few seconds in", () => {
  // A black or lens-cap first frame is the thing being avoided.
  assert.equal(posterSeekSeconds(null), 0); // unknown duration → first frame
  assert.equal(posterSeekSeconds(0), 0);
  assert.equal(posterSeekSeconds(-5), 0);
  assert.equal(posterSeekSeconds(30), 3); // 10% of 30s
  assert.equal(posterSeekSeconds(12.5), 1.25);
  // Very long clips stay near the start: the cap binds.
  assert.equal(posterSeekSeconds(600), POSTER_SEEK_CAP_SECONDS);
  assert.ok(POSTER_SEEK_FRACTION > 0 && POSTER_SEEK_FRACTION < 0.5);
  assert.ok(POSTER_SEEK_CAP_SECONDS > 0 && POSTER_SEEK_CAP_SECONDS <= 10);
});

test("parseFfprobeDuration reads ffprobe's duration csv output", () => {
  assert.equal(parseFfprobeDuration("12.500000\n"), 12.5);
  assert.equal(parseFfprobeDuration("0.250\n"), 0.25);
  assert.equal(parseFfprobeDuration("N/A\n"), null);
  assert.equal(parseFfprobeDuration(""), null);
  assert.equal(parseFfprobeDuration(undefined), null);
});

test("the extractor probes the duration, seeks, and returns the frame ffmpeg wrote", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "poster-run-"));
  const clip = path.join(dir, "clip.mp4");
  await writeFile(clip, "fake-video-bytes");
  const commands = [];
  const run = async (cmd, args) => {
    commands.push([cmd, args]);
    if (cmd === "ffprobe") return { stdout: "100.000000\n" };
    // ffmpeg: "write" the sampled frame to its output path.
    const out = args.at(-1);
    await writeFile(out, "jpeg-bytes");
    return { stdout: "" };
  };

  const extract = createFfmpegPosterExtractor({ run });
  const frame = await extract({ filePath: clip });

  assert.equal(frame?.toString(), "jpeg-bytes");
  assert.deepEqual(commands[0][1].slice(-1), [clip]); // ffprobe read the clip
  // 10% of 100s would be 10s; the cap keeps it a few seconds in.
  const seekIndex = commands[1][1].indexOf("-ss");
  assert.equal(commands[1][1][seekIndex + 1], String(POSTER_SEEK_CAP_SECONDS));
  assert.ok(commands[1][1].includes("-frames:v"));
  assert.ok(commands[1][1].includes("1"));
});

test("the extractor falls back to the first frame when probing fails", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "poster-run-"));
  const clip = path.join(dir, "clip.webm");
  await writeFile(clip, "fake-video-bytes");
  const run = async (cmd, args) => {
    if (cmd === "ffprobe") throw new Error("no duration header");
    await writeFile(args.at(-1), "first-frame");
    return { stdout: "" };
  };

  const frame = await createFfmpegPosterExtractor({ run })({ filePath: clip });

  assert.equal(frame?.toString(), "first-frame");
});

test("the extractor answers null — never throws — when ffmpeg fails", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "poster-run-"));
  const clip = path.join(dir, "clip.avi");
  await writeFile(clip, "corrupt-bytes");
  const run = async (cmd) => {
    if (cmd === "ffprobe") return { stdout: "10\n" };
    throw new Error("decoder error");
  };

  assert.equal(await createFfmpegPosterExtractor({ run })({ filePath: clip }), null);
});
