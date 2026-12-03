import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { fakeAccountsWorker } from "./testing/index.mjs";

// Unit tests run in workerd, so WebCrypto behaves exactly as in production
// (e.g. crypto.subtle.timingSafeEqual, the PBKDF2 iteration cap). The test
// Worker is configured like an app (test/wrangler.test.jsonc): its ACCOUNTS
// service binding resolves to the fake accounts service, run as an
// auxiliary Worker exactly as app test suites run it.
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./test/wrangler.test.jsonc" },
      miniflare: {
        compatibilityDate: "2026-10-15",
        compatibilityFlags: ["nodejs_compat"],
        workers: [fakeAccountsWorker()],
      },
    }),
  ],
  test: { include: ["test/**/*.test.ts"] },
});
