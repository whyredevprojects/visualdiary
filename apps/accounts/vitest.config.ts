import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { fakeAccountsWorker } from "@workspace/accounts/testing";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          // Pinned so local .dev.vars never leak into test runs. Test-only keys.
          BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0123456789",
          BETTER_AUTH_URL: "https://accounts.deskdrawer.work",
          COOKIE_DOMAIN: "deskdrawer.work",
          ALLOWED_EMAIL_DOMAINS: "",
          RESEND_API_KEY: "",
          EMAIL_FROM_ADDRESS: "",
          TURNSTILE_SITE_KEY: "",
          TURNSTILE_SECRET_KEY: "",
          // The identity schema (owned by Sprint Diary until M7).
          TEST_MIGRATIONS: await readD1Migrations(
            path.join(import.meta.dirname, "../sprint-diary/migrations"),
          ),
        },
        // The fake accounts service, for the contract test (test/contract.test.ts).
        workers: [{ ...fakeAccountsWorker(), name: "fake-accounts" }],
        serviceBindings: {
          FAKE_ACCOUNTS: { name: "fake-accounts", entrypoint: "AccountsService" },
        },
      },
    })),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/apply-migrations.ts"],
  },
});
