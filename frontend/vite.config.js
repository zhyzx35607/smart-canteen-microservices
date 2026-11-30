import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: {
    rollupOptions: {
      input: Object.fromEntries(["index", "user", "merchant", "screen"].map(page => [
        page, fileURLToPath(new URL(`./${page}.html`, import.meta.url))
      ]))
    }
  }
});
