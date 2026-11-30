import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Unit tests run in workerd, so WebCrypto behaves exactly as in production
// (e.g. crypto.subtle.timingSafeEqual, the PBKDF2 iteration cap).
export default defineConfig({
  plugins: [
    cloudflareTest({
      miniflare: { compatibilityDate: "2026-10-15", compatibilityFlags: ["nodejs_compat"] },
    }),
  ],
  test: { include: ["test/**/*.test.ts"] },
});
