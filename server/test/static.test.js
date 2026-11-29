import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import http from "node:http";

import { createStaticHandler } from "../src/static.js";

async function makeDistDir() {
  const dir = await mkdtemp(path.join(tmpdir(), "static-dist-"));
  await mkdir(path.join(dir, "assets"));
  await writeFile(path.join(dir, "index.html"), "<html>app</html>");
  await writeFile(path.join(dir, "assets", "app.js"), "console.log(1)");
  return dir;
}

/** Serve requests through the handler on an ephemeral port. */
async function withServer(distDir, fn) {
  const handler = createStaticHandler(distDir);
  const server = http.createServer(async (req, res) => {
    const handled = await handler(req, res, new URL(req.url, "http://localhost").pathname);
    if (!handled) send(res, 404, "not found\n");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function send(res, status, body, type = "text/plain") {
  res.writeHead(status, {
    "content-type": type,
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

test("serves index.html at /", async () => {
  await withServer(await makeDistDir(), async (base) => {
    const res = await fetch(base + "/");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/html");
    assert.equal(await res.text(), "<html>app</html>");
  });
});

test("serves built assets with a content type", async () => {
  await withServer(await makeDistDir(), async (base) => {
    const res = await fetch(base + "/assets/app.js");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/javascript");
    assert.equal(await res.text(), "console.log(1)");
  });
});

test("does not handle paths outside the dist dir", async () => {
  await withServer(await makeDistDir(), async (base) => {
    const res = await fetch(base + "/%2e%2e/package.json");
    assert.equal(res.status, 404);
  });
});

test("malformed percent-encoding declines, not 500s", async () => {
  await withServer(await makeDistDir(), async (base) => {
    assert.equal((await fetch(base + "/%zz")).status, 404);
  });
});

test("does not handle unknown files or non-GET methods", async () => {
  await withServer(await makeDistDir(), async (base) => {
    assert.equal((await fetch(base + "/nope.js")).status, 404);
    assert.equal((await fetch(base + "/", { method: "POST" })).status, 404);
  });
});

test("a missing dist dir handles nothing (dev mode: vite serves the SPA)", async () => {
  await withServer(path.join(tmpdir(), "static-absent-"), async (base) => {
    assert.equal((await fetch(base + "/")).status, 404);
  });
});
