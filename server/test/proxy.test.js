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

/** Serve one file; honor single-part Range requests like a WebDAV server.
 * `refuse(url)` answers 401 instead — for upstream-auth failure tests. */
async function withUpstream(fn, { refuse = () => false } = {}) {
  const server = http.createServer((req, res) => {
    if (req.method !== "GET" || !req.url.startsWith("/files/")) {
      res.writeHead(404).end();
      return;
    }
    if (refuse(req.url)) {
      res.writeHead(401).end();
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
    await fn(base, thumbDir);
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

// --- /poster: Poster Frames for Video Assets (issue #19) ------------------

/** A fake extractor: counts calls, returns one jpeg buffer (or null).
 * Use `.calls` (a getter) — destructuring would snapshot it at 0. */
function fakeExtractor({ fail = false } = {}) {
  let calls = 0;
  const extract = async () => {
    calls += 1;
    if (fail) return null;
    return Buffer.from(`poster-frame-${calls}`);
  };
  return { extract, get calls() { return calls; } };
}

test("/poster answers 415 for a non-Video Asset and 400 without params", async () => {
  await withUpstream(async (upstreamBase) => {
    await withProxy({ extractPoster: fakeExtractor().extract }, async (proxyBase) => {
      const q = `base=${encodeURIComponent(upstreamBase + "/")}`;
      assert.equal(
        (await fetch(`${proxyBase}/poster?${q}&assetPath=${encodeURIComponent("/files/a.jpg")}`)).status,
        415,
      );
      assert.equal((await fetch(`${proxyBase}/poster?${q}`)).status, 400);
    });
  });
});

test("/poster extracts a Poster Frame and serves it as image/jpeg", async () => {
  await withUpstream(async (upstreamBase, upstream) => {
    let sawAuth;
    upstream.on("request", (req) => {
      if (req.url.startsWith("/files/")) sawAuth = req.headers.authorization;
    });
    const extractor = fakeExtractor();
    await withProxy({ extractPoster: extractor.extract }, async (proxyBase) => {
      const res = await fetch(
        `${proxyBase}/poster?base=${encodeURIComponent(upstreamBase + "/")}` +
          `&assetPath=${encodeURIComponent("/files/clip.mp4")}&etag=%22v1%22`,
        { headers: { authorization: "Basic dXNlcjpwYXNz" } },
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("content-type"), "image/jpeg");
      assert.equal(await res.text(), "poster-frame-1");
      assert.equal(extractor.calls, 1);
      // The credentials travel per request to the origin.
      assert.equal(sawAuth, "Basic dXNlcjpwYXNz");
    });
  });
});

test("/poster serves a re-run Sortie from the etag-keyed cache without extracting again", async () => {
  await withUpstream(async (upstreamBase) => {
    const extractor = fakeExtractor();
    await withProxy({ extractPoster: extractor.extract }, async (proxyBase) => {
      const url =
        `${proxyBase}/poster?base=${encodeURIComponent(upstreamBase + "/")}` +
        `&assetPath=${encodeURIComponent("/files/clip.mp4")}&etag=%22v1%22`;
      const first = await fetch(url);
      const second = await fetch(url);
      assert.equal(first.status, 200);
      assert.equal(second.status, 200);
      assert.equal(await second.text(), "poster-frame-1");
      assert.equal(extractor.calls, 1); // second hit came from the disk cache
    });
  });
});

test("/poster degrades to a non-200 when extraction yields no frame, never a 500", async () => {
  await withUpstream(async (upstreamBase) => {
    const extractor = fakeExtractor({ fail: true });
    await withProxy({ extractPoster: extractor.extract }, async (proxyBase) => {
      const res = await fetch(
        `${proxyBase}/poster?base=${encodeURIComponent(upstreamBase + "/")}` +
          `&assetPath=${encodeURIComponent("/files/clip.mp4")}`,
      );
      assert.equal(res.status, 502); // the client maps this to "no preview"
    });
  });
});

test("/poster and /meta stage their temp clips outside the size-capped thumbnail cache dir", async () => {
  // A full downloaded clip is neither a Thumbnail nor a Poster Frame: it
  // must not live, even transiently, in the THUMB_MAX_BYTES-capped cache
  // dir where it would evict real cached entries. The extractor's own
  // temp output already lives in the OS temp dir; staging matches it.
  await withUpstream(async (upstreamBase) => {
    let extractorPath;
    const extractor = async ({ filePath }) => {
      extractorPath = filePath;
      return Buffer.from("poster-frame-1");
    };
    let videoParserPath;
    const videoParser = async ({ filePath }) => {
      videoParserPath = filePath;
      return { duration: 12.5, width: 1920, height: 1080 };
    };
    await withProxy(
      { extractPoster: extractor, parseVideoMeta: videoParser },
      async (proxyBase, thumbDir) => {
        const q = `base=${encodeURIComponent(upstreamBase + "/")}`;
        await fetch(`${proxyBase}/poster?${q}&assetPath=${encodeURIComponent("/files/clip.mp4")}`);
        await fetch(`${proxyBase}/meta?${q}&assetPath=${encodeURIComponent("/files/clip.mp4")}`);

        assert.ok(extractorPath, "the extractor was never invoked");
        assert.ok(videoParserPath, "the video parser was never invoked");
        const outside = (filePath) =>
          !path.resolve(filePath).startsWith(path.resolve(thumbDir) + path.sep);
        assert.ok(outside(extractorPath), `staged clip inside the cache dir: ${extractorPath}`);
        assert.ok(outside(videoParserPath), `staged clip inside the cache dir: ${videoParserPath}`);
      },
    );
  });
});

test("/poster answers 502 when the origin refuses the clip", async () => {
  await withUpstream(
    async (upstreamBase) => {
      const extractor = fakeExtractor();
      await withProxy({ extractPoster: extractor.extract }, async (proxyBase) => {
        const res = await fetch(
          `${proxyBase}/poster?base=${encodeURIComponent(upstreamBase + "/")}` +
            `&assetPath=${encodeURIComponent("/files/private.mp4")}`,
        );
        assert.equal(res.status, 502);
        assert.equal(extractor.calls, 0);
      });
    },
    { refuse: (url) => url.startsWith("/files/private.mp4") },
  );
});

// --- /meta: recorded facts about an Asset (issue #20) ---------------------

/** A fake photo parser: counts calls, returns a fixed metadata object
 * (or null). `.calls` is a getter — destructuring would snapshot 0. */
function fakePhotoParser({ fail = false, meta = null } = {}) {
  let calls = 0;
  const parse = async () => {
    calls += 1;
    if (fail) return null;
    return meta ?? {
      dateTaken: "2026-01-01T10:00:00.000Z",
      gps: { latitude: 48.8584, longitude: 2.2945 },
    };
  };
  return { parse, get calls() { return calls; } };
}

/** A fake video parser with the same shape. */
function fakeVideoParser({ fail = false, meta = null } = {}) {
  let calls = 0;
  const parse = async () => {
    calls += 1;
    if (fail) return null;
    return meta ?? { duration: 12.5, width: 1920, height: 1080 };
  };
  return { parse, get calls() { return calls; } };
}

test("/meta answers 415 for a non-Asset extension and 400 without params", async () => {
  await withUpstream(async (upstreamBase) => {
    await withProxy(
      { parsePhotoMeta: fakePhotoParser().parse, parseVideoMeta: fakeVideoParser().parse },
      async (proxyBase) => {
        const q = `base=${encodeURIComponent(upstreamBase + "/")}`;
        assert.equal(
          (await fetch(`${proxyBase}/meta?${q}&assetPath=${encodeURIComponent("/files/notes.txt")}`)).status,
          415,
        );
        assert.equal((await fetch(`${proxyBase}/meta?${q}`)).status, 400);
      },
    );
  });
});

test("/meta parses a Photo (RAW included) and serves the recorded facts as JSON", async () => {
  await withUpstream(async (upstreamBase, upstream) => {
    let sawAuth;
    upstream.on("request", (req) => {
      if (req.url.startsWith("/files/")) sawAuth = req.headers.authorization;
    });
    const photoParser = fakePhotoParser();
    await withProxy(
      { parsePhotoMeta: photoParser.parse, parseVideoMeta: fakeVideoParser().parse },
      async (proxyBase) => {
        const res = await fetch(
          `${proxyBase}/meta?base=${encodeURIComponent(upstreamBase + "/")}` +
            `&assetPath=${encodeURIComponent("/files/shot.cr2")}&etag=%22v1%22`,
          { headers: { authorization: "Basic dXNlcjpwYXNz" } },
        );
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("content-type"), "application/json");
        assert.deepEqual(await res.json(), {
          kind: "photo",
          dateTaken: "2026-01-01T10:00:00.000Z",
          gps: { latitude: 48.8584, longitude: 2.2945 },
        });
        assert.equal(photoParser.calls, 1);
        assert.equal(sawAuth, "Basic dXNlcjpwYXNz"); // credentials reach the origin
      },
    );
  });
});

test("/meta probes a Video for duration and resolution", async () => {
  await withUpstream(async (upstreamBase) => {
    const videoParser = fakeVideoParser();
    await withProxy(
      { parsePhotoMeta: fakePhotoParser().parse, parseVideoMeta: videoParser.parse },
      async (proxyBase) => {
        const res = await fetch(
          `${proxyBase}/meta?base=${encodeURIComponent(upstreamBase + "/")}` +
            `&assetPath=${encodeURIComponent("/files/clip.mp4")}&etag=%22v1%22`,
        );
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), {
          kind: "video",
          duration: 12.5,
          width: 1920,
          height: 1080,
        });
        assert.equal(videoParser.calls, 1);
      },
    );
  });
});

test("/meta serves a re-run Sortie from the etag-keyed cache without re-downloading or re-parsing", async () => {
  await withUpstream(async (upstreamBase, upstream) => {
    let downloads = 0;
    upstream.on("request", (req) => {
      if (req.url.startsWith("/files/")) downloads += 1;
    });
    const photoParser = fakePhotoParser();
    await withProxy(
      { parsePhotoMeta: photoParser.parse, parseVideoMeta: fakeVideoParser().parse },
      async (proxyBase) => {
        const url =
          `${proxyBase}/meta?base=${encodeURIComponent(upstreamBase + "/")}` +
          `&assetPath=${encodeURIComponent("/files/a.jpg")}&etag=%22v1%22`;
        const first = await fetch(url);
        const second = await fetch(url);
        assert.equal(first.status, 200);
        assert.equal(second.status, 200);
        assert.deepEqual(await second.json(), await first.json());
        assert.equal(photoParser.calls, 1); // one parse ever
        assert.equal(downloads, 1); // one download ever
      },
    );
  });
});

test("/meta re-fetches when the etag changes", async () => {
  await withUpstream(async (upstreamBase) => {
    const photoParser = fakePhotoParser();
    await withProxy(
      { parsePhotoMeta: photoParser.parse, parseVideoMeta: fakeVideoParser().parse },
      async (proxyBase) => {
        const make = (etag) =>
          `${proxyBase}/meta?base=${encodeURIComponent(upstreamBase + "/")}` +
          `&assetPath=${encodeURIComponent("/files/a.jpg")}&etag=${encodeURIComponent(etag)}`;
        await fetch(make('"v1"'));
        await fetch(make('"v2"'));
        assert.equal(photoParser.calls, 2); // the file changed: parse again
      },
    );
  });
});

test("/meta degrades to a non-200 when parsing yields nothing, never a 500", async () => {
  await withUpstream(async (upstreamBase) => {
    await withProxy(
      { parsePhotoMeta: fakePhotoParser({ fail: true }).parse, parseVideoMeta: fakeVideoParser().parse },
      async (proxyBase) => {
        const res = await fetch(
          `${proxyBase}/meta?base=${encodeURIComponent(upstreamBase + "/")}` +
            `&assetPath=${encodeURIComponent("/files/opaque.dng")}`,
        );
        assert.equal(res.status, 502); // the client maps this to "no metadata"
      },
    );
  });
});

test("/meta answers 502 when the origin refuses the Asset", async () => {
  await withUpstream(
    async (upstreamBase) => {
      const photoParser = fakePhotoParser();
      await withProxy(
        { parsePhotoMeta: photoParser.parse, parseVideoMeta: fakeVideoParser().parse },
        async (proxyBase) => {
          const res = await fetch(
            `${proxyBase}/meta?base=${encodeURIComponent(upstreamBase + "/")}` +
              `&assetPath=${encodeURIComponent("/files/private.jpg")}`,
          );
          assert.equal(res.status, 502);
          assert.equal(photoParser.calls, 0);
        },
      );
    },
    { refuse: (url) => url.startsWith("/files/private.jpg") },
  );
});

test("/meta answers 200 with absent fields when the parser finds nothing useful", async () => {
  await withUpstream(async (upstreamBase) => {
    await withProxy(
      {
        parsePhotoMeta: fakePhotoParser({ meta: {} }).parse,
        parseVideoMeta: fakeVideoParser().parse,
      },
      async (proxyBase) => {
        const res = await fetch(
          `${proxyBase}/meta?base=${encodeURIComponent(upstreamBase + "/")}` +
            `&assetPath=${encodeURIComponent("/files/a.jpg")}`,
        );
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), { kind: "photo" });
      },
    );
  });
});

// --- /playback: native <video> streaming with Range (issue #19) ----------

test("/playback streams the clip with query credentials and Range passthrough", async () => {
  await withUpstream(async (upstreamBase, upstream) => {
    let sawAuth;
    let sawRange;
    upstream.on("request", (req) => {
      if (req.url.startsWith("/files/")) {
        sawAuth = req.headers.authorization;
        sawRange = req.headers.range;
      }
    });
    await withProxy({}, async (proxyBase) => {
      const res = await fetch(
        `${proxyBase}/playback?base=${encodeURIComponent(upstreamBase + "/")}` +
          `&assetPath=${encodeURIComponent("/files/clip.mp4")}` +
          `&auth=${encodeURIComponent("Basic dXNlcjpwYXNz")}`,
        { headers: { range: "bytes=0-3" } },
      );
      assert.equal(res.status, 206);
      assert.equal(res.headers.get("content-range"), "bytes 0-3/17");
      assert.equal(await res.text(), "byte");
      assert.equal(sawAuth, "Basic dXNlcjpwYXNz");
      assert.equal(sawRange, "bytes=0-3");
    });
  });
});

test("/playback without a Range header streams the whole clip; 400 without params", async () => {
  await withUpstream(async (upstreamBase) => {
    await withProxy({}, async (proxyBase) => {
      const res = await fetch(
        `${proxyBase}/playback?base=${encodeURIComponent(upstreamBase + "/")}` +
          `&assetPath=${encodeURIComponent("/files/clip.mp4")}` +
          `&auth=${encodeURIComponent("Basic dXNlcjpwYXNz")}`,
      );
      assert.equal(res.status, 200);
      assert.equal(await res.text(), "bytes-of-clip.mp4");

      const bad = await fetch(`${proxyBase}/playback?assetPath=/files/clip.mp4`);
      assert.equal(bad.status, 400);
    });
  });
});
