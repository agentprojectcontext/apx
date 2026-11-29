import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./preview",
  testMatch: "calls.spec.ts",
  workers: 1,
  retries: 0,
  use: { baseURL: "http://127.0.0.1:7497", locale: "en-US", screenshot: "only-on-failure" },
  webServer: {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    command: "node apps/web/node_modules/vite/bin/vite.js apps/web --host 127.0.0.1 --port 7497 --strictPort",
    env: { APX_URL: "http://127.0.0.1:9" },
    url: "http://127.0.0.1:7497",
    reuseExistingServer: false,
  },
});
