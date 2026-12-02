import { defineConfig, devices } from "@playwright/test";

/**
 * Browser end-to-end tests: the real Worker and SPA (`vite dev` with the
 * Cloudflare plugin and local D1), driven by Playwright in Chromium.
 *
 * Isolation: every run starts from empty databases in e2e/.state (deleted,
 * then migrated, by `pnpm run e2e:server`), never the developer's own
 * .wrangler/state. CLOUDFLARE_ENV=e2e makes the dev server read the
 * committed, test-only `.dev.vars.e2e` instead of a developer's `.dev.vars`.
 */
const PORT = 5198;
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  outputDir: "test-results",
  // Every test signs up its own user, so tests can't see each other's data;
  // one worker keeps the single dev server (and local D1) unhurried.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL,
    // Fixed so dates never depend on the machine running the suite. The
    // users' stored zone is set to the same one (see e2e/helpers.ts).
    timezoneId: "Europe/Amsterdam",
    locale: "en-GB",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "pnpm run e2e:server",
    url: `${baseURL}/api/config`,
    // A stale server would carry data from an earlier run.
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "ignore",
    stderr: "pipe",
    env: {
      CLOUDFLARE_ENV: "e2e",
      SANDGLASS_PERSIST_TO: "e2e/.state",
      E2E_PORT: String(PORT),
    },
  },
});
