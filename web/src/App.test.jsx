import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App.jsx";
import { WebDAVClient } from "./lib/webdav.js";

function multistatusXml(entries, selfPath) {
  const responses = [
    `<D:response><D:href>${selfPath}</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`,
    ...entries.map(
      (e) =>
        `<D:response><D:href>${e.path}</D:href><D:propstat><D:prop><D:resourcetype>${
          e.isFolder ? "<D:collection/>" : ""
        }</D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`,
    ),
  ].join("");
  return `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${responses}</D:multistatus>`;
}

const fetchImpl = vi.fn(async (url) => {
  if (url === "/dav/" || url === "/dav") {
    return {
      ok: true,
      status: 207,
      text: async () =>
        multistatusXml([{ path: "/Photos", isFolder: true }], "/"),
    };
  }
  return { ok: true, status: 207, text: async () => multistatusXml([], url.slice(4)) };
});

function clientFactory(options) {
  return new WebDAVClient({ ...options, fetchImpl });
}

describe("App", () => {
  it("starts on the Connect screen", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "Connect" })).toBeInTheDocument();
    expect(screen.getByLabelText(/server url/i)).toBeInTheDocument();
  });

  it("moves to the Sort screen once a Sortie starts", async () => {
    const user = userEvent.setup();
    render(<App clientFactory={clientFactory} />);

    await user.type(screen.getByLabelText(/server url/i), "http://dav.test/");
    await user.type(screen.getByLabelText(/username/i), "alice");
    await user.type(screen.getByLabelText(/password/i), "secret");
    await user.click(screen.getByRole("button", { name: /browse/i }));
    await screen.findByRole("heading", { name: /^\/$/ });
    await user.click(screen.getByRole("button", { name: "Use this folder" }));
    await user.click(screen.getByRole("button", { name: /start sorting/i }));

    await screen.findByRole("heading", { name: "Sorting /" });
    expect(screen.getByText(/no photos to sort/i)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Connect" })).not.toBeInTheDocument();
  });
});
