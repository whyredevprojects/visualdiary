// `@workspace/accounts/testing`: wiring for the fake accounts service in Node-side
// configs (vitest.config.ts, vite.config.ts). The fake itself runs in workerd.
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
 * resolves to it.
 */
export function fakeAccountsWorker() {
  return {
    name: "accounts",
    modules: true,
    scriptPath: FAKE_ACCOUNTS_WORKER_PATH,
    compatibilityDate: "2026-10-15",
    compatibilityFlags: ["nodejs_compat"],
  };
}

/** The binding to add to `miniflare.serviceBindings` when there is no wrangler `services` entry. */
export const ACCOUNTS_SERVICE_BINDING = {
  ACCOUNTS: { name: "accounts", entrypoint: "AccountsService" },
};
