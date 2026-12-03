/**
 * Starts the app for the end-to-end suite (playwright.config.ts runs this as
 * its webServer, via `pnpm run e2e:server`): `vite dev` on the fixed port,
 * with CLOUDFLARE_ENV=e2e so the dev server reads the committed, test-only
 * `.dev.vars.e2e` instead of a developer's own `.dev.vars`. The home app has
 * no database, so there is no state to reset.
 *
 * Runs with Node's built-in type stripping (Node 22.18+), no build step.
 */

import { spawn } from "node:child_process";
import path from "node:path";

const appDir = path.resolve(import.meta.dirname, "..");
const port = process.env.E2E_PORT ?? "5196";

const vite = spawn("pnpm", ["exec", "vite", "dev", "--port", port, "--strictPort"], {
  cwd: appDir,
  env: { ...process.env, CLOUDFLARE_ENV: "e2e" },
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => vite.kill(signal));
}
vite.on("exit", (code) => process.exit(code ?? 0));
