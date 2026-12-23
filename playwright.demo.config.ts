import { defineConfig } from "@playwright/test";

/**
 * The browser journey of the idea-first flow, on the isolated demo (scripts/demo.sh): its own database, the
 * real web application and worker, and a fictional world in place of every outside service.
 */
export default defineConfig({
  testDir: "./e2e-demo",
  timeout: 120_000,
  retries: 0,
  workers: 1,
  use: { baseURL: "http://127.0.0.1:3200", headless: true },
  webServer: { command: "scripts/demo.sh", url: "http://127.0.0.1:3200/login", reuseExistingServer: false, timeout: 240_000 },
});
