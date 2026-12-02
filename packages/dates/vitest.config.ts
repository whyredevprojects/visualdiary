import { defineConfig } from "vitest/config";

// Pure functions: plain Node (full ICU) is enough.
export default defineConfig({
  test: { include: ["test/**/*.test.ts"] },
});
