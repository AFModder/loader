import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig(({ command }) => ({
  plugins: [react()],
  root: ".",
  // When the renderer is loaded via BrowserWindow.loadFile(), assets must be relative.
  // Otherwise Vite emits "/assets/..." which becomes "file:///assets/..." and the app shows a blank window.
  base: command === "serve" ? "/" : "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  resolve: {
    alias: {
      "@shared": path.resolve(__dirname, "src/shared"),
      "@renderer": path.resolve(__dirname, "src/renderer"),
    },
  },
}));

