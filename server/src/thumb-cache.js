import { readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";

/**
 * Keep the thumbnail disk cache under `maxBytes` by deleting the oldest
 * modified cache files first.
 *
 * @param {object} options
 * @param {string} options.dir Directory holding thumbnail cache files.
 * @param {number} options.maxBytes Maximum total size in bytes.
 * @returns {Promise<{deleted: string[], bytesFreed: number, totalBytes: number}>}
 */
export async function evictThumbCache({ dir, maxBytes }) {
  const entries = await readdir(dir);

  const files = [];
  let totalBytes = 0;
  for (const name of entries) {
    const file = path.join(dir, name);
    const info = await stat(file).catch((err) => {
      // A concurrent deletion (or a dangling entry) is not an error.
      if (err.code === "ENOENT") return null;
      throw err;
    });
    if (!info || !info.isFile()) continue;
    files.push({ path: file, size: info.size, mtimeMs: info.mtimeMs });
    totalBytes += info.size;
  }

  files.sort(
    (a, b) => a.mtimeMs - b.mtimeMs || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  );

  const deleted = [];
  let bytesFreed = 0;
  for (const file of files) {
    if (totalBytes <= maxBytes) break;
    const removed = await unlink(file.path).then(
      () => true,
      (err) => {
        if (err.code === "ENOENT") return false;
        throw err;
      },
    );
    if (!removed) {
      // Already gone: it no longer consumes cache space, but we didn't free it.
      totalBytes -= file.size;
      continue;
    }
    totalBytes -= file.size;
    bytesFreed += file.size;
    deleted.push(file.path);
  }

  return { deleted, bytesFreed, totalBytes };
}
