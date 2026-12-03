import type { AccountsAppBindings } from "@workspace/accounts/app";

/**
 * Bindings and variables declared in wrangler.jsonc / .dev.vars:
 * `ACCOUNTS` (service binding to the central accounts Worker, or the fake
 * locally), `APP_ORIGIN` (this app's public origin, no trailing slash) and
 * `ACCOUNTS_URL` (the login origin).
 */
export interface Env extends AccountsAppBindings {
  /** The built client: prerendered pages, the SPA shell, fonts, icons. */
  ASSETS: Fetcher;
}

export type AppEnv = { Bindings: Env };

declare global {
  namespace Cloudflare {
    interface Env {
      ACCOUNTS: import("@workspace/accounts/service").AccountsApi;
      APP_ORIGIN: string;
      ACCOUNTS_URL: string;
    }
  }
}
