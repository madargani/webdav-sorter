import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, utimes, readdir, mkdir, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { evictThumbCache } from "../src/thumb-cache.js";

async function makeCacheDir(entries) {
  const dir = await mkdtemp(path.join(tmpdir(), "thumb-cache-"));
  for (const { name, size, mtimeMs } of entries) {
    const file = path.join(dir, name);
    await writeFile(file, Buffer.alloc(size, 0x61));
    if (mtimeMs != null) {
      const seconds = mtimeMs / 1000;
      await utimes(file, seconds, seconds);
    }
  }
  return dir;
}

async function names(dir) {
  return (await readdir(dir)).sort();
}

test("leaves the cache untouched when it is under the cap", async () => {
  const dir = await makeCacheDir([
    { name: "a.webp", size: 100, mtimeMs: 1_000_000 },
    { name: "b.webp", size: 100, mtimeMs: 2_000_000 },
  ]);

  const result = await evictThumbCache({ dir, maxBytes: 1_000 });

  assert.deepEqual(await names(dir), ["a.webp", "b.webp"]);
  assert.deepEqual(result.deleted, []);
  assert.equal(result.bytesFreed, 0);
  assert.equal(result.totalBytes, 200);
});

test("deletes oldest-modified files until total is under the cap", async () => {
  const dir = await makeCacheDir([
    { name: "newest.webp", size: 100, mtimeMs: 3_000_000 },
    { name: "oldest.webp", size: 100, mtimeMs: 1_000_000 },
    { name: "middle.webp", size: 100, mtimeMs: 2_000_000 },
  ]);

  const result = await evictThumbCache({ dir, maxBytes: 150 });

  assert.deepEqual(await names(dir), ["newest.webp"]);
  assert.deepEqual(result.deleted, [
    path.join(dir, "oldest.webp"),
    path.join(dir, "middle.webp"),
  ]);
  assert.equal(result.bytesFreed, 200);
  assert.equal(result.totalBytes, 100);
});

test("deletes nothing when total size is exactly the cap", async () => {
  const dir = await makeCacheDir([
    { name: "a.webp", size: 100, mtimeMs: 1_000_000 },
    { name: "b.webp", size: 100, mtimeMs: 2_000_000 },
  ]);

  const result = await evictThumbCache({ dir, maxBytes: 200 });

  assert.deepEqual(await names(dir), ["a.webp", "b.webp"]);
  assert.deepEqual(result.deleted, []);
  assert.equal(result.totalBytes, 200);
});

test("breaks equal mtimes deterministically by path", async () => {
  const dir = await makeCacheDir([
    { name: "b.webp", size: 100, mtimeMs: 1_000_000 },
    { name: "a.webp", size: 100, mtimeMs: 1_000_000 },
    { name: "c.webp", size: 100, mtimeMs: 1_000_000 },
  ]);

  const result = await evictThumbCache({ dir, maxBytes: 100 });

  assert.deepEqual(await names(dir), ["c.webp"]);
  assert.deepEqual(result.deleted, [
    path.join(dir, "a.webp"),
    path.join(dir, "b.webp"),
  ]);
});

test("ignores directories and entries that vanish while scanning", async () => {
  const dir = await makeCacheDir([
    { name: "keep.webp", size: 100, mtimeMs: 1_000_000 },
  ]);
  await mkdir(path.join(dir, "nested"));
  await writeFile(path.join(dir, "nested", "big.webp"), Buffer.alloc(5_000, 0x61));
  await symlink(path.join(dir, "already-gone.webp"), path.join(dir, "gone.webp"));

  const result = await evictThumbCache({ dir, maxBytes: 100 });

  assert.deepEqual(await names(dir), ["gone.webp", "keep.webp", "nested"]);
  assert.deepEqual(result.deleted, []);
  assert.equal(result.totalBytes, 100);
});
