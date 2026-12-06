import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// fileURLToPath, not .pathname: the latter yields "/C:/..." on Windows and breaks the alias.
const srcDir = fileURLToPath(new URL("./src", import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": srcDir },
  },
  clearScreen: false,
  server: {
    // Bind IPv4 explicitly: WebKitGTK resolves `localhost` to 127.0.0.1, and a
    // default Vite bind on this machine ended up on ::1 only, so the desktop
    // window showed "Could not connect to localhost".
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    watch: {
      ignored: [
        "**/src-tauri/**",
        "**/flatpak/**",
        "**/.flatpak-builder/**",
        "**/build/**",
        "**/dist/**",
      ],
    },
  },
  build: {
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    css: false,
    globals: false,
    restoreMocks: true,
  },
});
