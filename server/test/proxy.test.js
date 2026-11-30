// Proxy edge tests (issue #19): the real proxy handler on an ephemeral
// port against a stub upstream WebDAV server. No real ffmpeg — the
// Poster Frame extractor is injected (spec: Testing Decisions).

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import http from "node:http";

import { createProxy } from "../src/proxy.js";

// --- Stub upstream WebDAV server ------------------------------------------

/** Serve one file; honor single-part Range requests like a WebDAV server. */
async function withUpstream(fn) {
  const server = http.createServer((req, res) => {
    if (req.method !== "GET" || !req.url.startsWith("/files/")) {
      res.writeHead(404).end();
      return;
    }
    const body = Buffer.from(`bytes-of-${req.url.slice("/files/".length)}`);
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    if (range) {
      const start = range[1] === "" ? 0 : Number(range[1]);
      const end = range[2] === "" ? body.length - 1 : Math.min(Number(range[2]), body.length - 1);
      if (start > end || start >= body.length) {
        res.writeHead(416, { "content-range": `bytes */${body.length}` }).end();
        return;
      }
      res.writeHead(206, {
        "content-type": "application/octet-stream",
        "content-length": end - start + 1,
        "content-range": `bytes ${start}-${end}/${body.length}`,
        "accept-ranges": "bytes",
      });
      res.end(body.subarray(start, end + 1));
      return;
    }
    res.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-length": body.length,
      "accept-ranges": "bytes",
      etag: '"v1"',
    });
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base, server);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

// --- Proxy harness --------------------------------------------------------

async function withProxy(options, fn) {
  const thumbDir = await mkdtemp(path.join(tmpdir(), "proxy-thumbs-"));
  const server = createProxy({ thumbDir, staticDir: tmpdir(), ...options });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

// --- /dav passthrough, including Range (issue #19) ------------------------

test("GET /dav without Range returns the whole file", async () => {
  await withUpstream(async (upstreamBase) => {
    await withProxy({}, async (proxyBase) => {
      const res = await fetch(`${proxyBase}/dav/files/clip.mp4`, {
        headers: { "x-webdav-base": upstreamBase + "/" },
      });
      assert.equal(res.status, 200);
      assert.equal(await res.text(), "bytes-of-clip.mp4");
    });
  });
});

test("GET /dav with a Range header gets 206 partial content passthrough", async () => {
  await withUpstream(async (upstreamBase) => {
    await withProxy({}, async (proxyBase) => {
      const res = await fetch(`${proxyBase}/dav/files/clip.mp4`, {
        headers: { "x-webdav-base": upstreamBase + "/", range: "bytes=6-10" },
      });
      assert.equal(res.status, 206);
      assert.equal(res.headers.get("content-range"), "bytes 6-10/17");
      assert.equal(await res.text(), "of-cl");
    });
  });
});

test("GET /dav passes the Authorization header to the origin", async () => {
  await withUpstream(async (upstreamBase, upstream) => {
    let sawAuth;
    upstream.on("request", (req) => {
      if (req.url.startsWith("/files/")) sawAuth = req.headers.authorization;
    });
    await withProxy({}, async (proxyBase) => {
      await fetch(`${proxyBase}/dav/files/clip.mp4`, {
        headers: { "x-webdav-base": upstreamBase + "/", authorization: "Basic dXNlcjpwYXNz" },
      });
      assert.equal(sawAuth, "Basic dXNlcjpwYXNz");
    });
  });
});
