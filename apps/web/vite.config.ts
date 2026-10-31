import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";

// Must match the API's default port (apps/server/src/config.ts).
const API_TARGET = `http://127.0.0.1:${process.env.BUDDY_PORT ?? 47321}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    // 127.0.0.1 (not "localhost") so the API's Host/Origin guard sees a trusted origin.
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: { "/api": API_TARGET },
  },
  build: { outDir: "dist", sourcemap: true },
  test: {
    environment: "jsdom",
    globals: false,
    setupFiles: ["./src/test/setup.ts"],
    css: false,
  },
});
