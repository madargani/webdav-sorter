#!/usr/bin/env bash
#
# Smoke test for the development WebDAV server (docker compose).
#
# It exercises the exact semantics the sorter depends on:
#   - PROPFIND Depth: 1 lists the seeded source folder
#   - MOVE with "Overwrite: F" into an existing filename FAILS (Conflict)
#   - MOVE with "Overwrite: F" into a free filename succeeds
#
# The server is real; nothing is mocked. The script is idempotent: it creates
# throwaway files, removes them, and always tears the stack down with
# `docker compose down -v`, even on failure.

set -euo pipefail
cd "$(dirname "$0")/.."

PORT="${WEBDAV_PORT:-8080}"
BASE="http://127.0.0.1:${PORT}"
USER="${WEBDAV_USER:-dev}"
PASS="${WEBDAV_PASS:-devpass}"
READY_TIMEOUT="${READY_TIMEOUT:-60}"

compose() { docker compose "$@"; }

cleanup() {
  # Best-effort removal of throwaway files, then always destroy the stack.
  if [[ -n "${RUN_ID:-}" ]]; then
    curl -sS -u "${USER}:${PASS}" -X DELETE \
      "${BASE}/photos/keep/smoke-${RUN_ID}.jpg" >/dev/null 2>&1 || true
    curl -sS -u "${USER}:${PASS}" -X DELETE \
      "${BASE}/photos/trips/smoke-${RUN_ID}-moved.jpg" >/dev/null 2>&1 || true
    curl -sS -u "${USER}:${PASS}" -X DELETE \
      "${BASE}/photos/smoke-${RUN_ID}.jpg" >/dev/null 2>&1 || true
  fi
  compose down -v --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

pass() {
  echo "ok - $*"
}

http_status() {
  curl -sS -o /dev/null -w '%{http_code}' -u "${USER}:${PASS}" "$@"
}

# ---------------------------------------------------------------------------
# Start and wait for readiness
# ---------------------------------------------------------------------------
echo "==> starting dev WebDAV (compose)"
compose up -d

echo "==> waiting for ${BASE} (timeout ${READY_TIMEOUT}s)"
ready=0
for _ in $(seq 1 "${READY_TIMEOUT}"); do
  status="$(http_status -X PROPFIND -H 'Depth: 0' "${BASE}/photos/" || true)"
  if [[ "${status}" == "207" ]]; then
    ready=1
    break
  fi
  sleep 1
done
[[ "${ready}" == "1" ]] || fail "WebDAV server did not become ready in ${READY_TIMEOUT}s"
pass "server ready (PROPFIND /photos/ -> 207)"

# ---------------------------------------------------------------------------
# PROPFIND Depth: 1 lists the seed layout
# ---------------------------------------------------------------------------
listing="$(curl -sS -u "${USER}:${PASS}" -X PROPFIND -H 'Depth: 1' "${BASE}/photos/")"
grep -q 'IMG_0001.jpg' <<<"${listing}" || fail "Depth:1 listing is missing IMG_0001.jpg"
grep -q 'IMG_0002.png' <<<"${listing}" || fail "Depth:1 listing is missing IMG_0002.png"
grep -q 'IMG_0003.webp' <<<"${listing}" || fail "Depth:1 listing is missing IMG_0003.webp"
grep -q 'IMG_0004.heic' <<<"${listing}" || fail "Depth:1 listing is missing IMG_0004.heic"
grep -q 'IMG_0005.dng' <<<"${listing}" || fail "Depth:1 listing is missing IMG_0005.dng"
grep -q 'VID_0001.mp4' <<<"${listing}" || fail "Depth:1 listing is missing VID_0001.mp4"
grep -q 'VID_0002.mov' <<<"${listing}" || fail "Depth:1 listing is missing VID_0002.mov"
grep -q 'VID_0003.webm' <<<"${listing}" || fail "Depth:1 listing is missing VID_0003.webm"
grep -q 'notes.txt' <<<"${listing}" || fail "Depth:1 listing is missing notes.txt"
grep -q 'keep/' <<<"${listing}" || fail "Depth:1 listing is missing the keep/ destination"
grep -q 'trips/' <<<"${listing}" || fail "Depth:1 listing is missing the trips/ destination"
pass "PROPFIND Depth:1 lists photos, videos, non-photos and destination folders"

# ---------------------------------------------------------------------------
# Prepare throwaway files: one source, one existing destination filename
# ---------------------------------------------------------------------------
RUN_ID="$(date +%s)-$$"
SRC="/photos/smoke-${RUN_ID}.jpg"
DEST_CONFLICT="/photos/keep/smoke-${RUN_ID}.jpg"
DEST_FREE="/photos/trips/smoke-${RUN_ID}-moved.jpg"

curl -sS -u "${USER}:${PASS}" -X PUT --data-binary @devdata/photos/IMG_0001.jpg \
  "${BASE}${SRC}" -o /dev/null
curl -sS -u "${USER}:${PASS}" -X PUT --data-binary 'destination sentinel' \
  "${BASE}${DEST_CONFLICT}" -o /dev/null

[[ "$(http_status "${BASE}${SRC}")" == "200" ]] || fail "source file was not created"
[[ "$(http_status "${BASE}${DEST_CONFLICT}")" == "200" ]] || fail "conflict destination was not created"

# ---------------------------------------------------------------------------
# MOVE into an existing filename must FAIL with Overwrite: F
# ---------------------------------------------------------------------------
conflict_status="$(http_status -X MOVE \
  -H "Destination: ${BASE}${DEST_CONFLICT}" \
  -H 'Overwrite: F' \
  "${BASE}${SRC}")"
[[ "${conflict_status}" == "412" ]] \
  || fail "MOVE onto an existing filename should return 412, got ${conflict_status}"
pass "MOVE onto existing filename fails with 412 (Conflict)"

# Both files must still be intact (no clobber, no partial move).
[[ "$(http_status "${BASE}${SRC}")" == "200" ]] \
  || fail "source disappeared after a failed MOVE"
conflict_body="$(curl -sS -u "${USER}:${PASS}" "${BASE}${DEST_CONFLICT}")"
[[ "${conflict_body}" == "destination sentinel" ]] \
  || fail "existing destination was modified by a failed MOVE"
pass "failed MOVE left both files untouched"

# ---------------------------------------------------------------------------
# MOVE into a free filename must succeed
# ---------------------------------------------------------------------------
move_status="$(http_status -X MOVE \
  -H "Destination: ${BASE}${DEST_FREE}" \
  -H 'Overwrite: F' \
  "${BASE}${SRC}")"
[[ "${move_status}" =~ ^20[14]$ ]] \
  || fail "successful MOVE should return 201 or 204, got ${move_status}"
[[ "$(http_status "${BASE}${SRC}")" == "404" ]] \
  || fail "source still exists after a successful MOVE"
moved_size="$(curl -sS -u "${USER}:${PASS}" "${BASE}${DEST_FREE}" | wc -c | tr -d ' ')"
seed_size="$(wc -c < devdata/photos/IMG_0001.jpg | tr -d ' ')"
[[ "${moved_size}" == "${seed_size}" ]] \
  || fail "moved file size ${moved_size} does not match seed size ${seed_size}"
pass "MOVE into free filename succeeds (${move_status}) with bytes intact"

# ---------------------------------------------------------------------------
# Poster Frame extraction with the real ffmpeg (dev/Docker only — never
# CI; spec #19 Testing Decisions). The extractor must sample a jpeg from
# partway into a seeded clip without touching it.
# ---------------------------------------------------------------------------
command -v ffmpeg >/dev/null || fail "ffmpeg is not installed (dev environment requirement)"
seed_bytes="$(wc -c < devdata/photos/VID_0001.mp4 | tr -d ' ')"
poster_bytes="$(node --input-type=module -e '
import { createFfmpegPosterExtractor } from "./server/src/poster-extractor.js";
const frame = await createFfmpegPosterExtractor()({ filePath: "devdata/photos/VID_0001.mp4" });
if (!frame) process.exit(1);
process.stdout.write(String(frame.length));
')"
[[ -n "${poster_bytes}" && "${poster_bytes}" != "0" ]] \
  || fail "real ffmpeg produced no Poster Frame for the seeded clip"
[[ "$(wc -c < devdata/photos/VID_0001.mp4 | tr -d ' ')" == "${seed_bytes}" ]] \
  || fail "Poster Frame extraction modified the clip"
pass "real ffmpeg extracts a ${poster_bytes}-byte Poster Frame from the seed clip"

echo "PASS: dev WebDAV server supports PROPFIND, MOVE, Overwrite: F, and Poster Frame extraction"
