import { defineConfig, devices } from "@playwright/test";

/**
 * The cross-app suite (central-login plan, M4): the real accounts Worker
 * and three apps, each in its own dev server, talking over service bindings
 * through the local dev registry, as `pnpm dev:suite` does by hand.
 *
 * | Server             | Port | Mode                                          |
 * | ------------------ | ---- | --------------------------------------------- |
 * | accounts           | 5176 | CLOUDFLARE_ENV=suite (`.dev.vars.suite`)      |
 * | Tidemark           | 5199 | its e2e server, ACCOUNTS_MODE=suite (no fake) |
 * | Sandglass          | 5198 | the same                                      |
 * | Desk Drawer (home) | 5197 | the same                                      |
 *
 * The apps' `.dev.vars.e2e` already point ACCOUNTS_URL at port 5176, and
 * their e2e ports are in the registry (packages/accounts/src/apps.ts), so
 * the login page sends people back to them. Sign-in emails land in the
 * accounts dev mailbox. Every run starts from empty local state.
 *
 * Run: `pnpm --filter accounts run e2e:suite`. The ports must be free: don't
 * run it alongside a dev server or another e2e suite.
 */

const ACCOUNTS = "http://localhost:5176";
const TIDEMARK = "http://localhost:5199";
const SANDGLASS = "http://localhost:5198";
const HOME = "http://localhost:5197";

/** Every server registers itself in, and looks the others up from, the same dev registry. */
const registry = process.env.CLOUDFLARE_DEV_REGISTRY_PATH
  ? { CLOUDFLARE_DEV_REGISTRY_PATH: process.env.CLOUDFLARE_DEV_REGISTRY_PATH }
  : {};

function app(name: string, base: string, readyPath: string, persistVar: string | null) {
  return {
    command: `pnpm --filter ${name} run e2e:server`,
    url: `${base}${readyPath}`,
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: "ignore" as const,
    stderr: "pipe" as const,
    env: {
      ...registry,
      // No fake accounts Worker: the ACCOUNTS binding reaches the real one.
      ACCOUNTS_MODE: "suite",
      CLOUDFLARE_ENV: "e2e",
      E2E_PORT: new URL(base).port,
      ...(persistVar ? { [persistVar]: "e2e/.state-suite" } : {}),
    },
  };
}

export default defineConfig({
  testDir: "e2e-suite",
  testMatch: "**/*.spec.ts",
  outputDir: "test-results-suite",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never", outputFolder: "playwright-report-suite" }]]
    : [["list"]],
  use: {
    locale: "en-GB",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node e2e/server.ts",
      url: `${ACCOUNTS}/api/config`,
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: "ignore",
      stderr: "pipe",
      env: {
        ...registry,
        ACCOUNTS_E2E_ENV: "suite",
        ACCOUNTS_PERSIST_TO: "e2e/.state-suite",
        E2E_PORT: "5176",
      },
    },
    // Ready once its own API answers; Desk Drawer's /api/auth/session only
    // answers 200 once the accounts Worker can be reached over the binding.
    app("tidemark", TIDEMARK, "/api/config", "TIDEMARK_PERSIST_TO"),
    app("sandglass", SANDGLASS, "/api/config", "SANDGLASS_PERSIST_TO"),
    app("home", HOME, "/api/auth/session", null),
  ],
});
