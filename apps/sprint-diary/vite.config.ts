import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fakeAccountsAuxiliaryWorker } from "@workspace/accounts/testing";
import { defineConfig } from "vite";

/**
 * The ACCOUNTS service binding, locally. By default (`pnpm dev`) the dev
 * server runs the fake accounts Worker beside the app, and "Sign in" opens
 * a plain form at /api/auth/dev-login. `pnpm dev:suite` (ACCOUNTS_MODE=suite)
 * runs no fake, so the binding reaches a running `pnpm --filter accounts dev`
 * through the local dev registry; set ACCOUNTS_URL=http://localhost:5176 in
 * .dev.vars for that. Never part of a build: a Worker named "accounts" must
 * not be deployed from here.
 */
function accountsWorkers(command: "build" | "serve") {
  if (command !== "serve" || process.env.ACCOUNTS_MODE === "suite") return [];
  return [fakeAccountsAuxiliaryWorker()];
}

export default defineConfig(({ command }) => ({
  plugins: [react(), tailwindcss(), cloudflare({ auxiliaryWorkers: accountsWorkers(command) })],
  // The port the accounts registry lists for Sprint Diary in development.
  server: { port: 5173 },
  build: {
    // Budget for the main client chunk (React, React Router and zod).
    // Raise it deliberately, not casually.
    chunkSizeWarningLimit: 560,
  },
}));
