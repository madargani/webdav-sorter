import { describe, it, expect, vi } from "vitest";
import { WebDAVClient } from "./webdav.js";

const SERVER = "https://dav.example.com/remote.php/dav/files/alice/";

function clientWith(fetchImpl) {
  return new WebDAVClient({
    serverUrl: SERVER,
    username: "alice",
    password: "secret",
    fetchImpl,
  });
}

function reply(body, status = 207) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  };
}

describe("WebDAVClient.listFolder", () => {
  it("sends a Depth: 1 PROPFIND through the proxy with stateless credentials", async () => {
    const fetchImpl = vi.fn(async () => reply(multistatus("")));

    await clientWith(fetchImpl).listFolder("/photos/Summer 2024");

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("/dav/photos/Summer%202024");
    expect(init.method).toBe("PROPFIND");
    expect(init.headers.Depth).toBe("1");
    expect(init.headers.Authorization).toBe(`Basic ${btoa("alice:secret")}`);
    expect(init.headers["x-webdav-base"]).toBe(SERVER);
  });

  it("parses namespaced multistatus into entries, decoding hrefs and skipping the folder itself", async () => {
    const fetchImpl = vi.fn(async () =>
      reply(
        multistatus(`
          <D:response>
            <D:href>/remote.php/dav/files/alice/photos/Summer%202024/</D:href>
            <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop>
              <D:status>HTTP/1.1 200 OK</D:status></D:propstat>
          </D:response>
          <D:response>
            <D:href>/remote.php/dav/files/alice/photos/Summer%202024/Day%201/</D:href>
            <D:propstat><D:prop>
              <D:resourcetype><D:collection/></D:resourcetype>
              <D:getlastmodified>Wed, 29 May 2024 08:30:00 GMT</D:getlastmodified>
              <D:getetag>"folder-etag"</D:getetag>
            </D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
          </D:response>
          <D:response>
            <D:href>/remote.php/dav/files/alice/photos/Summer%202024/Beach%20%C3%A9t%C3%A9.jpg</D:href>
            <D:propstat><D:prop>
              <D:resourcetype/>
              <D:getlastmodified>Sat, 01 Jun 2024 12:00:00 GMT</D:getlastmodified>
              <D:getetag>"abc123"</D:getetag>
              <D:getcontentlength>2048</D:getcontentlength>
            </D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
          </D:response>
        `)
      )
    );

    const entries = await clientWith(fetchImpl).listFolder(
      "/remote.php/dav/files/alice/photos/Summer 2024"
    );

    expect(entries).toEqual([
      {
        name: "Day 1",
        path: "/remote.php/dav/files/alice/photos/Summer 2024/Day 1",
        isFolder: true,
        lastModified: "2024-05-29T08:30:00.000Z",
        etag: '"folder-etag"',
        size: null,
      },
      {
        name: "Beach été.jpg",
        path: "/remote.php/dav/files/alice/photos/Summer 2024/Beach été.jpg",
        isFolder: false,
        lastModified: "2024-06-01T12:00:00.000Z",
        etag: '"abc123"',
        size: 2048,
      },
    ]);
  });

  it("handles default-namespace XML, absolute hrefs, and missing properties", async () => {
    const fetchImpl = vi.fn(async () =>
      reply(
        multistatus(
          `<response>
             <href>https://dav.example.com/dav/photos/loose%20file.png</href>
             <propstat><prop><resourcetype/><getlastmodified>not a date</getlastmodified></prop>
               <status>HTTP/1.1 200 OK</status></propstat>
           </response>
           <response>
             <href>/dav/photos/other.jpg</href>
             <propstat><prop><resourcetype/></prop><status>HTTP/1.1 404 Not Found</status></propstat>
             <propstat><prop><getcontentlength>77</getcontentlength></prop>
               <status>HTTP/1.1 200 OK</status></propstat>
           </response>`,
          ""
        ).replace('xmlns:D="DAV:"', 'xmlns="DAV:"').replaceAll("D:", "")
      )
    );

    const entries = await clientWith(fetchImpl).listFolder("/dav/photos");

    expect(entries).toEqual([
      {
        name: "loose file.png",
        path: "/dav/photos/loose file.png",
        isFolder: false,
        lastModified: null,
        etag: null,
        size: null,
      },
      {
        name: "other.jpg",
        path: "/dav/photos/other.jpg",
        isFolder: false,
        lastModified: null,
        etag: null,
        size: 77,
      },
    ]);
  });

  it("surfaces a non-2xx response as a WebDAVError carrying the status", async () => {
    const fetchImpl = vi.fn(async () => reply("denied", 401));

    await expect(clientWith(fetchImpl).listFolder("/photos")).rejects.toMatchObject({
      name: "WebDAVError",
      status: 401,
    });
  });
});

describe("WebDAVClient.move", () => {
  it("MOVEs through the proxy with Overwrite: F and an absolute Destination", async () => {
    const fetchImpl = vi.fn(async () => reply("", 201));

    const result = await clientWith(fetchImpl).move(
      "/remote.php/dav/files/alice/photos/Beach été.jpg",
      "/remote.php/dav/files/alice/archive/Beach été.jpg"
    );

    expect(result).toEqual({ ok: true, conflict: false, status: 201 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      "/dav/remote.php/dav/files/alice/photos/Beach%20%C3%A9t%C3%A9.jpg"
    );
    expect(init.method).toBe("MOVE");
    expect(init.headers.Overwrite).toBe("F");
    expect(init.headers.Destination).toBe(
      "https://dav.example.com/remote.php/dav/files/alice/archive/Beach%20%C3%A9t%C3%A9.jpg"
    );
    expect(init.headers.Authorization).toBe(`Basic ${btoa("alice:secret")}`);
    expect(init.headers["x-webdav-base"]).toBe(SERVER);
  });

  it("reports HTTP 412 as a Conflict", async () => {
    const fetchImpl = vi.fn(async () => reply("", 412));

    await expect(
      clientWith(fetchImpl).move("/photos/a.jpg", "/archive/a.jpg")
    ).resolves.toEqual({ ok: false, conflict: true, status: 412 });
  });

  it.each([409, 423, 500])(
    "reports HTTP %i as a non-conflict Failure",
    async (status) => {
      const fetchImpl = vi.fn(async () => reply("", status));

      await expect(
        clientWith(fetchImpl).move("/photos/a.jpg", "/archive/a.jpg")
      ).resolves.toEqual({ ok: false, conflict: false, status });
    }
  );

  it("reports a network failure as a Failure rather than throwing", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    });

    const result = await clientWith(fetchImpl).move("/photos/a.jpg", "/archive/a.jpg");

    expect(result).toMatchObject({ ok: false, conflict: false, status: 0 });
    expect(result.error).toBeInstanceOf(Error);
  });
});

function multistatus(responses) {
  return `<?xml version="1.0" encoding="utf-8"?>
    <D:multistatus xmlns:D="DAV:">
      ${responses}
    </D:multistatus>`;
}
