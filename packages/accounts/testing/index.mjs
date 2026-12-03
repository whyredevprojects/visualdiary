// `@workspace/accounts/testing`: wiring for the fake accounts service in Node-side
// configs (vitest.config.ts, vite.config.ts). The fake itself runs in workerd.
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FAKE_ACCOUNTS_WORKER_PATH = fileURLToPath(
  new URL("./fake-accounts-worker.mjs", import.meta.url),
);
export const FAKE_ACCOUNTS_WRANGLER_CONFIG = fileURLToPath(
  new URL("./wrangler.fake.jsonc", import.meta.url),
);
export const FAKE_COOKIE_NAME = "deskdrawer-fake.session_token";

/**
 * Miniflare worker options for the fake, for `cloudflareTest({ miniflare: {
 * workers: [fakeAccountsWorker()] } })`. Named "accounts", so a wrangler
 * `services` binding to service "accounts", entrypoint "AccountsService",
 * resolves to it. `modulesRoot` is the fake's own folder: miniflare's default
 * (the config's folder) can't name a script outside it, and the Worker then
 * fails at startup with only "internal error".
 */
export function fakeAccountsWorker() {
  return {
    name: "accounts",
    modules: true,
    scriptPath: FAKE_ACCOUNTS_WORKER_PATH,
    modulesRoot: path.dirname(FAKE_ACCOUNTS_WORKER_PATH),
    compatibilityDate: "2026-10-15",
    compatibilityFlags: ["nodejs_compat"],
  };
}

/**
 * The fake as a Vite auxiliary Worker, for `cloudflare({ auxiliaryWorkers:
 * [fakeAccountsAuxiliaryWorker()] })`. The name is pinned: under
 * CLOUDFLARE_ENV=e2e the plugin would otherwise call it "accounts-e2e", and
 * the app's ACCOUNTS binding (service "accounts") wouldn't resolve.
 */
export function fakeAccountsAuxiliaryWorker() {
  return { configPath: FAKE_ACCOUNTS_WRANGLER_CONFIG, config: { name: "accounts" } };
}

/** The binding to add to `miniflare.serviceBindings` when there is no wrangler `services` entry. */
export const ACCOUNTS_SERVICE_BINDING = {
  ACCOUNTS: { name: "accounts", entrypoint: "AccountsService" },
};
