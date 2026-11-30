// Pinned WebDAV host (ticket #21, ADR 0002): when WEBDAV_BASE_URL is set,
// the proxy is a forwarder to exactly that origin. These tests hit the
// proxy's HTTP edge with a stub upstream, per the spec's testing decision:
// external behavior only — what the proxy accepts and rejects.

import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { pathToFileURL } from "node:url";

const PIN = "http://dav.example.com/remote.php/dav";
const OTHER = "http://evil.example.com";

/** Serve the proxy handler on an ephemeral port; hand the base to fn. */
async function withProxy(env, fn) {
  const { createProxyHandler } = await import("../src/index.js");
  const handler = createProxyHandler(env);
  const server = http.createServer((req, res) => {
    handler(req, res).catch((err) => {
      res.writeHead(500);
      res.end(`${err.message}\n`);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

/** A stub upstream that records the request and answers 200 "upstream ok". */
async function withUpstream(fn) {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, base: req.headers["x-webdav-base"] ?? null });
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("upstream ok");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base, seen);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("/config reports no pinned base when WEBDAV_BASE_URL is unset", async () => {
  await withProxy({}, async (base) => {
    const res = await fetch(base + "/config");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/json");
    assert.deepEqual(await res.json(), { webdavBaseUrl: null });
  });
});

test("/config reports the pinned base when WEBDAV_BASE_URL is set", async () => {
  await withProxy({ WEBDAV_BASE_URL: PIN }, async (base) => {
    const res = await fetch(base + "/config");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { webdavBaseUrl: PIN });
  });
});

test("an unparseable WEBDAV_BASE_URL fails fast at handler creation", async () => {
  const { createProxyHandler } = await import("../src/index.js");
  assert.throws(() => createProxyHandler({ WEBDAV_BASE_URL: "not a url" }), /WEBDAV_BASE_URL/);
});

test("pinned: a /dav request whose base matches the pin is forwarded", async () => {
  await withUpstream(async (upstreamBase, seen) => {
    await withProxy({ WEBDAV_BASE_URL: upstreamBase }, async (base) => {
      const res = await fetch(base + "/dav/", {
        headers: { "x-webdav-base": upstreamBase },
      });
      assert.equal(res.status, 200);
      assert.equal(await res.text(), "upstream ok");
      assert.equal(seen[0].url, "/");
    });
  });
});

test("pinned: a /dav request whose base differs from the pin is rejected", async () => {
  await withProxy({ WEBDAV_BASE_URL: PIN }, async (base) => {
    await withUpstream(async (upstreamBase, seen) => {
      const res = await fetch(base + "/dav/", {
        headers: { "x-webdav-base": upstreamBase },
      });
      assert.equal(res.status, 403);
      const body = await res.text();
      assert.match(body, /pinned/i);
      assert.match(body, new RegExp(PIN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      assert.equal(seen.length, 0); // never reached the upstream
    });
  });
});

test("pinned: the pin matches regardless of trailing slash", async () => {
  await withUpstream(async (upstreamBase, seen) => {
    await withProxy({ WEBDAV_BASE_URL: upstreamBase + "/" }, async (base) => {
      const res = await fetch(base + "/dav/", { headers: { "x-webdav-base": upstreamBase } });
      assert.equal(res.status, 200);
      assert.equal(seen.length, 1);
    });
  });
});

test("unpinned: a /dav request with any base is forwarded as today", async () => {
  await withProxy({}, async (base) => {
    await withUpstream(async (upstreamBase, seen) => {
      const res = await fetch(base + "/dav/", { headers: { "x-webdav-base": upstreamBase } });
      assert.equal(res.status, 200);
      assert.equal(seen.length, 1);
    });
  });
});

test("pinned: a /thumb request whose base differs from the pin is rejected", async () => {
  await withProxy({ WEBDAV_BASE_URL: PIN }, async (base) => {
    const res = await fetch(
      base + `/thumb?base=${encodeURIComponent(OTHER)}&photoPath=/a.jpg`,
    );
    assert.equal(res.status, 403);
    assert.match(await res.text(), /pinned/i);
  });
});

test("pinned: a /meta request whose base differs from the pin is rejected", async () => {
  await withProxy({ WEBDAV_BASE_URL: PIN }, async (base) => {
    const res = await fetch(
      base + `/meta?base=${encodeURIComponent(OTHER)}&assetPath=/a.jpg`,
    );
    assert.equal(res.status, 403);
    assert.match(await res.text(), /pinned/i);
  });
});
