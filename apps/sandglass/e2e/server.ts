/**
 * Starts the app for the end-to-end suite (playwright.config.ts runs this as
 * its webServer, via `pnpm run e2e:server`):
 *
 *   1. deletes the suite's local state directory (default e2e/.state),
 *   2. applies Sandglass's local D1 migrations into it (accounts live in the
 *      fake accounts service the dev server runs beside the app; see
 *      vite.config.ts),
 *   3. starts `vite dev` on the fixed port with the same directory as the
 *      Cloudflare plugin's persistence root (SANDGLASS_PERSIST_TO, read by
 *      vite.config.ts).
 *
 * `wrangler … --persist-to <dir>` and the plugin's `persistState.path` both
 * keep D1 under `<dir>/v3/d1`, so the dev server sees the migrated databases.
 * CLOUDFLARE_ENV=e2e makes both read `.dev.vars.e2e` (test-only values)
 * instead of a developer's own `.dev.vars`.
 *
 * Runs with Node's built-in type stripping (Node 22.18+), no build step.
 */

import { spawn, spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";

const appDir = path.resolve(import.meta.dirname, "..");
const stateDir = process.env.SANDGLASS_PERSIST_TO ?? "e2e/.state";
const port = process.env.E2E_PORT ?? "5198";
const { CLOUDFLARE_ENV: _unused, ...inherited } = process.env;
const env = { ...inherited, CLOUDFLARE_ENV: "e2e", SANDGLASS_PERSIST_TO: stateDir };

if (!path.resolve(appDir, stateDir).startsWith(path.join(appDir, "e2e"))) {
  throw new Error(`Refusing to delete ${stateDir}: the e2e state must live under e2e/`);
}
rmSync(path.resolve(appDir, stateDir), { recursive: true, force: true });

for (const binding of ["DB"]) {
  const result = spawnSync(
    "pnpm",
    ["exec", "wrangler", "d1", "migrations", "apply", binding, "--local", "--persist-to", stateDir],
    // Migrations need no secrets, so no CLOUDFLARE_ENV (it only adds a warning).
    { cwd: appDir, env: inherited, stdio: ["ignore", "ignore", "inherit"] },
  );
  if (result.status !== 0) {
    console.error(`Applying ${binding} migrations failed`);
    process.exit(result.status ?? 1);
  }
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
