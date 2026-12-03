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
          // Pinned so local .dev.vars never leak into test runs. Test-only keys.
          APP_ORIGIN: "https://tidemark.test",
          ACCOUNTS_URL: "https://accounts.test",
          COACH_KEY_ENCRYPTION_KEY: "mbDXSaBUYevuYyobwe7sKFUwzzl//OMGuFrW1P0EQ2M=",
          VAPID_PRIVATE_JWK: JSON.stringify({
            kty: "EC",
            crv: "P-256",
            x: "WB-J5LEcy4ulvD5elkotpd-HiBIjaPJlSP-Wv8rGdjc",
            y: "B5iR7FwopJaZPsfZinMS7RSUeEVB2PKgjSCr1-_pl_A",
            d: "V63zhu326JiILtFtheloiQcsdPjz8po8j4JU3E9eG1A",
          }),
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
