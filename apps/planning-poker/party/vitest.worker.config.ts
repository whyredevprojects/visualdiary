import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { FAKE_ACCOUNTS_WORKER_PATH, fakeAccountsWorker } from "@workspace/accounts/testing";
import { defineConfig } from "vitest/config";

// The Worker (/api, the WebSocket gate and the room Durable Object) inside workerd, with local
// D1. Its ACCOUNTS service binding (wrangler.jsonc) resolves to the fake accounts service, run
// as an auxiliary Worker; tests sign people in with `env.ACCOUNTS.devSignIn`. The Durable
// Object's own logic is tested in Node by vitest.config.ts.
export default defineConfig({
  // Keep Vite's cache in the app's node_modules instead of creating party/node_modules
  cacheDir: "../node_modules/.vite-worker",
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: path.join(import.meta.dirname, "../wrangler.jsonc") },
      miniflare: {
        workers: [
          { ...fakeAccountsWorker(), modulesRoot: path.dirname(FAKE_ACCOUNTS_WORKER_PATH) },
        ],
        bindings: {
          // Pinned so local .dev.vars never leak into test runs.
          APP_ORIGIN: "https://poker.test",
          ACCOUNTS_URL: "https://accounts.test",
          // Planning Poker's own schema.
          TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, "../migrations")),
        },
      },
    })),
  ],
  test: {
    root: import.meta.dirname,
    include: ["worker-tests/**/*.test.ts"],
    setupFiles: ["./worker-tests/apply-migrations.ts"],
  },
});
