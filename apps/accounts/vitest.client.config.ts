import { defineConfig } from "vitest/config";

/**
 * Unit tests for the login SPA (src/client): plain logic and the HTTP
 * client against a stubbed fetch, in Node. The Worker's tests run in
 * workerd through vitest.config.ts.
 */
export default defineConfig({
  test: {
    include: ["src/client/**/*.test.ts"],
    environment: "node",
  },
});
