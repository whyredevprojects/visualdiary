import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { fakeAccountsAuxiliaryWorker } from "@workspace/accounts/testing";
import { defineConfig } from "vite";

/**
 * The ACCOUNTS service binding, locally. By default (`pnpm dev`, the e2e
 * suite) the dev server runs the fake accounts Worker beside the app, and
 * "Sign in" opens a plain form at /api/auth/dev-login. `pnpm dev:suite`
 * (ACCOUNTS_MODE=suite) runs no fake, so the binding reaches a running
 * `pnpm --filter accounts dev` through the local dev registry; set
 * ACCOUNTS_URL=http://localhost:5176 in .dev.vars for that. Never part of a
 * build: a Worker named "accounts" must not be deployed from here.
 */
function accountsWorkers(command: "build" | "serve") {
  if (command !== "serve" || process.env.ACCOUNTS_MODE === "suite") return [];
  return [fakeAccountsAuxiliaryWorker()];
}

export default defineConfig(({ command }) => ({
  // The home app's dev port in the accounts registry (packages/accounts/src/apps.ts).
  // Playwright's server uses 5197.
  server: { port: 5172 },
  plugins: [react(), cloudflare({ auxiliaryWorkers: accountsWorkers(command) })],
  build: {
    // Never inline assets as data: URIs. Small font subsets would otherwise be
    // inlined into the CSS, and the CSP (font-src 'self') blocks data: fonts.
    assetsInlineLimit: 0,
    // React, React DOM and the five Web Awesome components the pages use.
    chunkSizeWarningLimit: 500,
  },
}));
