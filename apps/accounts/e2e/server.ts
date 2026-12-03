/**
 * Starts the accounts Worker and login SPA for the end-to-end suite
 * (playwright.config.ts runs this as its webServer):
 *
 *   1. deletes the suite's local state directory (default e2e/.state),
 *   2. applies the identity migrations (Sprint Diary's, wrangler.jsonc's
 *      migrations_dir) into it,
 *   3. starts `vite dev` on the fixed port with that directory as the
 *      Cloudflare plugin's persistence root (ACCOUNTS_PERSIST_TO, read by
 *      vite.config.ts).
 *
 * CLOUDFLARE_ENV=e2e makes the dev server read `.dev.vars.e2e` (test-only
 * values, DEV_MAILBOX=1) instead of a developer's `.dev.vars`. The cross-app
 * suite (playwright.suite.config.ts) sets ACCOUNTS_E2E_ENV=suite instead:
 * `.dev.vars.suite`, port 5176, and the Worker registered as "accounts" so
 * the apps' dev servers reach it.
 *
 * Runs with Node's built-in type stripping (Node 22.18+), no build step.
 */

import { spawn, spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";

const appDir = path.resolve(import.meta.dirname, "..");
const stateDir = process.env.ACCOUNTS_PERSIST_TO ?? "e2e/.state";
const port = process.env.E2E_PORT ?? "5196";
const { CLOUDFLARE_ENV: _unused, ...inherited } = process.env;
const cloudflareEnv = process.env.ACCOUNTS_E2E_ENV ?? "e2e";
const env = { ...inherited, CLOUDFLARE_ENV: cloudflareEnv, ACCOUNTS_PERSIST_TO: stateDir };

if (!path.resolve(appDir, stateDir).startsWith(path.join(appDir, "e2e"))) {
  throw new Error(`Refusing to delete ${stateDir}: the e2e state must live under e2e/`);
}
rmSync(path.resolve(appDir, stateDir), { recursive: true, force: true });

const migrate = spawnSync(
  "pnpm",
  ["exec", "wrangler", "d1", "migrations", "apply", "DB", "--local", "--persist-to", stateDir],
  // Migrations need no secrets, so no CLOUDFLARE_ENV (it only adds a warning).
  { cwd: appDir, env: inherited, stdio: ["ignore", "ignore", "inherit"] },
);
if (migrate.status !== 0) {
  console.error("Applying the identity migrations failed");
  process.exit(migrate.status ?? 1);
}

const vite = spawn("pnpm", ["exec", "vite", "dev", "--port", port, "--strictPort"], {
  cwd: appDir,
  env,
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => vite.kill(signal));
}
vite.on("exit", (code) => process.exit(code ?? 0));
