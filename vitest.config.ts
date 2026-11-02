import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          // Pinned so local .dev.vars never leak into test runs.
          BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0123456789",
          BETTER_AUTH_URL: "https://diary.test",
          ALLOWED_EMAIL_DOMAINS: "",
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
