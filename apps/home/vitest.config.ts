import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { fakeAccountsWorker } from "@workspace/accounts/testing";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        // The ACCOUNTS binding (wrangler.jsonc) resolves to the fake accounts
        // service; tests sign in with env.ACCOUNTS.devSignIn (test/helpers.ts).
        workers: [fakeAccountsWorker()],
        bindings: {
          // Pinned so local .dev.vars never leak into test runs.
          APP_ORIGIN: "https://home.test",
          ACCOUNTS_URL: "https://accounts.test",
        },
      },
    }),
  ],
  test: {
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
  },
});
