import { defineConfig } from "@playwright/test";

const apiBase = process.env.E2E_API_BASE_URL || "http://localhost:8080";
const webBase = "http://127.0.0.1:5174";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 8_000 },
  workers: 1,
  reporter: "list",
  use: { baseURL: webBase, browserName: "chromium", headless: true },
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 5174 --strictPort",
    url: webBase,
    timeout: 30_000,
    reuseExistingServer: !process.env.CI,
    env: { VITE_API_BASE: apiBase }
  }
});
