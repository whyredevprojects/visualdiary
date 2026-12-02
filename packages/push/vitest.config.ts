import { defineConfig } from "vitest/config";

// WebCrypto, fetch, btoa and TextEncoder are globals in Node 22, so the
// protocol code runs here unchanged. Apps also cover it inside workerd
// (apps/tidemark/test/unit/push-crypto.test.ts checks the RFC 8291 vector).
export default defineConfig({
  test: { include: ["test/**/*.test.ts"] },
});
