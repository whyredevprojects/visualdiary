import { defineConfig, devices } from "@playwright/test";

/**
 * Browser end-to-end tests: the real Worker and client (`vite dev` with the
 * Cloudflare plugin), driven by Playwright in Chromium. CLOUDFLARE_ENV=e2e
 * makes the dev server read the committed, test-only `.dev.vars.e2e`.
 */
const PORT = 5197;
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  outputDir: "test-results",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL,
    locale: "en-GB",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "pnpm run e2e:server",
    url: `${baseURL}/api/auth/session`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "ignore",
    stderr: "pipe",
    env: { CLOUDFLARE_ENV: "e2e", E2E_PORT: String(PORT) },
  },
});
