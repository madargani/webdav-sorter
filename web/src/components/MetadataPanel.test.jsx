// Metadata Panel behavior tests (issue #20): rendered fields, source
// labels, and graceful degradation — fields that fail to parse simply
// don't render, and the panel never errors out. Network is mocked at
// the loader's fetch seam via a stand-in loader, mirroring the
// thumbnail-loader prior art.

import "@testing-library/jest-dom/vitest";
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import MetadataPanel from "./MetadataPanel.jsx";

afterEach(cleanup);

const photo = (over = {}) => ({
  path: "/Photos/a.jpg",
  name: "a.jpg",
  etag: '"a"',
  lastModified: "Fri, 02 Jan 2026 10:00:00 GMT",
  ...over,
});

/** A stand-in for createMetadataLoader's returned loader. */
function loaderFor(meta) {
  return async () => meta;
}

describe("MetadataPanel rendering", () => {
  it("shows the recorded date taken, labeled as recorded", async () => {
    render(
      <MetadataPanel
        asset={photo()}
        loadMetadata={loaderFor({
          kind: "photo",
          dateTaken: "2026-01-01T10:00:00.000Z",
          gps: { latitude: 48.505, longitude: 2.21 },
        })}
      />,
    );

    const panel = await screen.findByRole("region", { name: /metadata panel/i });
    await waitFor(() =>
      expect(panel).toHaveTextContent(/recorded capture date/i),
    );
    expect(panel).not.toHaveTextContent(/file date/i);
  });

  it("falls back to the file date, labeled honestly, when nothing was recorded", async () => {
    render(
      <MetadataPanel
        asset={photo()}
        loadMetadata={loaderFor({ kind: "photo" })}
      />,
    );

    const panel = await screen.findByRole("region", { name: /metadata panel/i });
    await waitFor(() => expect(panel).toHaveTextContent(/file date/i));
    expect(panel).toHaveTextContent(/2026/);
    expect(panel).toHaveTextContent(/no recorded metadata/i);
  });

  it("shows coordinates as decimal degrees with an external map link", async () => {
    render(
      <MetadataPanel
        asset={photo()}
        loadMetadata={loaderFor({
          kind: "photo",
          gps: { latitude: 48.505, longitude: 2.21 },
        })}
      />,
    );

    const panel = await screen.findByRole("region", { name: /metadata panel/i });
    await waitFor(() => expect(panel).toHaveTextContent(/48\.50500, 2\.21000/i));
    const link = screen.getByRole("link", { name: /open in a map/i });
    expect(link).toHaveAttribute("href", expect.stringContaining("openstreetmap.org"));
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });

  it("shows a Video's duration and resolution", async () => {
    render(
      <MetadataPanel
        asset={photo({ path: "/Photos/clip.mp4", name: "clip.mp4" })}
        loadMetadata={loaderFor({
          kind: "video",
          duration: 754,
          width: 1920,
          height: 1080,
        })}
      />,
    );

    const panel = await screen.findByRole("region", { name: /metadata panel/i });
    await waitFor(() => expect(panel).toHaveTextContent(/12:34/i));
    expect(panel).toHaveTextContent(/1920 × 1080/i);
  });

  it("omits fields that failed to parse instead of erroring", async () => {
    render(
      <MetadataPanel
        asset={photo({ path: "/Photos/clip.mp4", name: "clip.mp4" })}
        loadMetadata={loaderFor({ kind: "video", width: 1920, height: 1080 })}
      />,
    );

    const panel = await screen.findByRole("region", { name: /metadata panel/i });
    await waitFor(() => expect(panel).toHaveTextContent(/1920 × 1080/i));
    expect(panel).not.toHaveTextContent(/duration/i);
    expect(panel).not.toHaveTextContent(/coordinates/i);
  });

  it("degrades to the file date alone when the metadata fetch fails", async () => {
    render(<MetadataPanel asset={photo()} loadMetadata={loaderFor(null)} />);

    const panel = await screen.findByRole("region", { name: /metadata panel/i });
    await waitFor(() => expect(panel).toHaveTextContent(/file date/i));
    expect(panel).toHaveTextContent(/no recorded metadata/i);
    expect(panel).not.toHaveTextContent(/coordinates/i);
  });

  it("renders for a RAW Photo without a Thumbnail too", async () => {
    render(
      <MetadataPanel
        asset={photo({ path: "/Photos/r.cr2", name: "r.cr2" })}
        loadMetadata={loaderFor({ kind: "photo", dateTaken: "2026-01-01T10:00:00.000Z" })}
      />,
    );

    const panel = await screen.findByRole("region", { name: /metadata panel/i });
    await waitFor(() => expect(panel).toHaveTextContent(/recorded capture date/i));
  });

  it("never flashes the empty-state note while the metadata fetch is in flight", async () => {
    let resolveFetch;
    const deferred = new Promise((resolve) => {
      resolveFetch = resolve;
    });
    render(<MetadataPanel asset={photo()} loadMetadata={() => deferred} />);

    const panel = await screen.findByRole("region", { name: /metadata panel/i });
    expect(panel).toHaveTextContent(/loading metadata/i);
    // In flight: neither the fallback date nor the empty-state note yet.
    expect(panel).not.toHaveTextContent(/file date/i);
    expect(panel).not.toHaveTextContent(/no recorded metadata/i);

    resolveFetch(null);
    await waitFor(() => expect(panel).toHaveTextContent(/file date/i));
    expect(panel).toHaveTextContent(/no recorded metadata/i);
  });

  it("never throws — a rejecting loader degrades to the fallback date", async () => {
    render(
      <MetadataPanel
        asset={photo()}
        loadMetadata={async () => {
          throw new Error("boom");
        }}
      />,
    );

    const panel = await screen.findByRole("region", { name: /metadata panel/i });
    await waitFor(() => expect(panel).toHaveTextContent(/file date/i));
  });
});
