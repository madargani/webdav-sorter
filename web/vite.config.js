import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      // All WebDAV traffic goes through the backend proxy (ADR 0001).
      "/dav": "http://localhost:3001",
      "/thumb": "http://localhost:3001",
      "/poster": "http://localhost:3001",
      "/playback": "http://localhost:3001",
    },
  },
  // The WebDAV client parses multistatus XML with the browser's DOMParser,
  // so tests need a DOM implementation.
  test: {
    environment: "jsdom",
  },
});
