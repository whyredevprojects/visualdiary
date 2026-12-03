import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests for the login pages, against the Vite dev server (Worker +
 * SPA) in Chromium.
 *
 * - `pages.spec.ts` and `screenshots.spec.ts` answer every /api/* request
 *   from e2e/mock-api.ts, so they test the pages alone, whatever the Worker
 *   is doing.
 * - `google.spec.ts` signs in with Google against the fake Google
 *   (e2e/fake-google.ts, port 5195), which `.dev.vars.e2e` points the
 *   Worker at with GOOGLE_OAUTH_ORIGIN.
 * - `sign-in.spec.ts` drives the real Worker with the dev mailbox
 *   (CLOUDFLARE_ENV=e2e reads `.dev.vars.e2e`, DEV_MAILBOX=1). It skips
 *   itself when the Worker can't answer /api/config.
 *
 * Every run starts from an empty local D1 in e2e/.state.
 */
const PORT = 5196;
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  outputDir: "test-results",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL,
    locale: "en-GB",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node e2e/fake-google.ts",
      url: "http://localhost:5195/health",
      reuseExistingServer: false,
      timeout: 30_000,
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      command: "node e2e/server.ts",
      url: `${baseURL}/login`,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: "ignore",
      stderr: "pipe",
      env: { ACCOUNTS_PERSIST_TO: "e2e/.state", E2E_PORT: String(PORT) },
    },
  ],
});
