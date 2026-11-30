import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          // Pinned so local .dev.vars never leak into test runs. Test-only keys.
          BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0123456789",
          BETTER_AUTH_URL: "https://tidemark.test",
          ALLOWED_EMAIL_DOMAINS: "",
          RESEND_API_KEY: "",
          EMAIL_FROM: "",
          TURNSTILE_SITE_KEY: "",
          TURNSTILE_SECRET_KEY: "",
          COACH_KEY_ENCRYPTION_KEY: "mbDXSaBUYevuYyobwe7sKFUwzzl//OMGuFrW1P0EQ2M=",
          VAPID_PRIVATE_JWK: JSON.stringify({
            kty: "EC",
            crv: "P-256",
            x: "WB-J5LEcy4ulvD5elkotpd-HiBIjaPJlSP-Wv8rGdjc",
            y: "B5iR7FwopJaZPsfZinMS7RSUeEVB2PKgjSCr1-_pl_A",
            d: "V63zhu326JiILtFtheloiQcsdPjz8po8j4JU3E9eG1A",
          }),
          // Tidemark's own schema, and the shared identity schema (owned by Sprint Diary).
          TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, "migrations")),
          TEST_ACCOUNTS_MIGRATIONS: await readD1Migrations(
            path.join(import.meta.dirname, "../sprint-diary/migrations"),
          ),
        },
      },
    })),
  ],
  test: {
    include: ["test/**/*.test.ts", "src/**/*.test.ts"],
    setupFiles: ["./test/apply-migrations.ts"],
  },
});
