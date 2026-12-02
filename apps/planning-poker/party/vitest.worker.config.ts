import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// The Worker (/api, the WebSocket gate and the room Durable Object) inside workerd, with local
// D1. The Durable Object's own logic is tested in Node by vitest.config.ts.
export default defineConfig({
  // Keep Vite's cache in the app's node_modules instead of creating party/node_modules
  cacheDir: "../node_modules/.vite-worker",
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: path.join(import.meta.dirname, "../wrangler.jsonc") },
      miniflare: {
        bindings: {
          // Pinned so local .dev.vars never leak into test runs. Test-only keys.
          BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0123456789",
          BETTER_AUTH_URL: "https://poker.test",
          ALLOWED_EMAIL_DOMAINS: "",
          RESEND_API_KEY: "",
          EMAIL_FROM: "",
          TURNSTILE_SITE_KEY: "",
          TURNSTILE_SECRET_KEY: "",
          // Planning Poker's own schema, and the shared identity schema (owned by Sprint Diary).
          TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, "../migrations")),
          TEST_ACCOUNTS_MIGRATIONS: await readD1Migrations(
            path.join(import.meta.dirname, "../../sprint-diary/migrations"),
          ),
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
