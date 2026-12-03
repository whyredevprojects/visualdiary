import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * Where local D1 and other binding state lives. The end-to-end suite points
 * this at a throwaway directory so it never touches a developer's own
 * .wrangler/state.
 */
const persistTo = process.env.ACCOUNTS_PERSIST_TO;

/**
 * The cross-app e2e suite (CLOUDFLARE_ENV=suite, playwright.suite.config.ts)
 * runs this Worker beside the apps' dev servers, whose ACCOUNTS bindings
 * find it in the local dev registry by its name. Under CLOUDFLARE_ENV the
 * plugin would register it as "accounts-suite", so the name is pinned.
 */
const suite = process.env.CLOUDFLARE_ENV === "suite";

export default defineConfig({
  plugins: [
    react(),
    cloudflare({
      ...(persistTo ? { persistState: { path: persistTo } } : {}),
      ...(suite ? { config: { name: "accounts" } } : {}),
    }),
  ],
  // Apps' dev servers send people to http://localhost:5176/login.
  server: { port: 5176, strictPort: true },
  build: {
    // React, React Router and the Web Awesome components the login pages
    // use (≈ 145 kB gzipped). Raise deliberately, not casually.
    chunkSizeWarningLimit: 560,
  },
});
