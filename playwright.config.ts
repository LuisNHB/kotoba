import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

// Workers inherit this run's disposable database. Listing the tests creates no files.
process.env.KOTOBA_E2E_RUN ??= randomUUID();
const origin = "http://127.0.0.1:3210";
const helium = "/Applications/Helium.app/Contents/MacOS/Helium";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 120_000,
  expect: { timeout: 12_000 },
  workers: 1,
  reporter: "list",
  use: {
    baseURL: origin,
    browserName: "chromium",
    timezoneId: "Asia/Tokyo",
    viewport: { width: 1280, height: 800 },
    launchOptions: {
      executablePath: process.env.KOTOBA_E2E_CHROMIUM || (existsSync(helium) ? helium : undefined),
    },
  },
  webServer: {
    command: "node --import tsx tests/e2e/server.ts",
    url: origin,
    reuseExistingServer: false,
    timeout: 120_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
    env: { APP_ORIGIN: origin, KOTOBA_E2E_RUN: process.env.KOTOBA_E2E_RUN },
  },
});
