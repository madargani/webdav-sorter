import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // All WebDAV traffic goes through the backend proxy (ADR 0001).
      "/dav": "http://localhost:3001",
      "/thumb": "http://localhost:3001",
    },
  },
});
