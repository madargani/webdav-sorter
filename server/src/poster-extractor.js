// Poster Frame extraction (issue #19, terms: see ../GLOSSARY.md).
//
// A Video's Poster Frame is sampled partway into the clip — a small
// fraction of its duration, capped at a few seconds in — so the user is
// never staring at a black or lens-cap first frame. Extraction runs
// server-side via ffmpeg/ffprobe; the caller (proxy.js) injects this
// seam so tests never need real binaries (spec: Testing Decisions), and
// a real-ffmpeg smoke test runs only in the Docker/dev environment.
//
// Failure contract: extraction never throws — it answers null, meaning
// "no preview" (the Asset stays fully sortable).

import path from "node:path";
import { createHash } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { promisify } from "node:util";

const runCommand = promisify(execFile);

// The Poster Frame is sampled ~10% into the clip, capped so very long
// videos still show a frame from near the start ("a few seconds in").
export const POSTER_SEEK_FRACTION = 0.1;
export const POSTER_SEEK_CAP_SECONDS = 5;

/**
 * Where in the clip (seconds) the Poster Frame is sampled from.
 * An unknown duration falls back to the first frame.
 *
 * @param {number|null|undefined} durationSeconds
 * @returns {number}
 */
export function posterSeekSeconds(durationSeconds) {
  if (typeof durationSeconds !== "number" || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return 0;
  }
  return Math.min(durationSeconds * POSTER_SEEK_FRACTION, POSTER_SEEK_CAP_SECONDS);
}

/** Parse ffprobe's duration output ("12.500000\n" → 12.5). */
export function parseFfprobeDuration(text) {
  const value = Number.parseFloat(String(text ?? "").trim());
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Create the real Poster Frame extractor.
 *
 * @param {object} [options]
 * @param {string} [options.ffmpegPath] Default "ffmpeg" (in PATH; the
 *   Docker image installs it).
 * @param {string} [options.ffprobePath] Default "ffprobe".
 * @param {(cmd: string, args: string[]) => Promise<{stdout: string}>}
 *   [options.run] Injectable command runner, for tests.
 * @returns {(options: {filePath: string}) => Promise<Buffer|null>}
 */
export function createFfmpegPosterExtractor({
  ffmpegPath = "ffmpeg",
  ffprobePath = "ffprobe",
  run = runCommand,
} = {}) {
  return async function extractPosterFrame({ filePath }) {
    const outFile = path.join(
      tmpdir(),
      `poster-${createHash("sha1").update(filePath).digest("hex")}-${Date.now()}.jpg`,
    );
    try {
      let duration = null;
      try {
        const probe = await run(ffprobePath, [
          "-v", "error",
          "-show_entries", "format=duration",
          "-of", "csv=p=0",
          filePath,
        ]);
        duration = parseFfprobeDuration(probe.stdout);
      } catch {
        // No duration → fall back to the first frame.
      }

      const seek = posterSeekSeconds(duration);
      await run(ffmpegPath, [
        "-ss", String(seek),
        "-i", filePath,
        "-frames:v", "1",
        "-q:v", "4",
        "-y",
        outFile,
      ]);
      return await readFile(outFile);
    } catch (err) {
      console.error("poster frame extraction failed:", err);
      return null;
    } finally {
      await unlink(outFile).catch(() => {});
    }
  };
}
