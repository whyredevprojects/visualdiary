import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          // Pinned so local .dev.vars never leak into test runs.
          APP_ORIGIN: "https://home.test",
          ACCOUNTS_URL: "https://accounts.test",
          // Lets tests sign in as the stub user (src/worker/viewer.ts).
          STUB_VIEWER: "1",
        },
      },
    }),
  ],
  test: {
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
  },
});
