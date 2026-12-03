import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { fakeAccountsWorker } from "@workspace/accounts/testing";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        // The ACCOUNTS binding (wrangler.jsonc) resolves to the fake accounts
        // service; tests sign in with env.ACCOUNTS.devSignIn (test/helpers.ts).
        workers: [fakeAccountsWorker()],
        bindings: {
          // Pinned so local .dev.vars never leak into test runs.
          APP_ORIGIN: "https://diary.test",
          ACCOUNTS_URL: "https://accounts.test",
          TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, "migrations")),
        },
      },
    })),
  ],
  test: {
    include: ["test/**/*.test.ts", "src/**/*.test.ts"],
    setupFiles: ["./test/apply-migrations.ts"],
  },
});
