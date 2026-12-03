import type { AccountsAppBindings, AuthUser } from "@workspace/accounts/app";
import type { Database } from "./db/client";

export type { AuthUser } from "@workspace/accounts/app";

/** Bindings and variables declared in wrangler.jsonc / .dev.vars. */
export interface Env extends AccountsAppBindings {
  /** Sandglass's own data. Users live in the accounts service; rows reference them by id. */
  DB: D1Database;
  /** Secret: Web Push signing key, a P-256 private JWK as JSON. */
  VAPID_PRIVATE_JWK?: string;
}

/** Per-request values set by middleware. */
export interface Variables {
  db: Database;
  user: AuthUser;
}

export interface AppEnv {
  Bindings: Env;
  Variables: Variables;
}

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      ACCOUNTS: import("@workspace/accounts/service").AccountsApi;
      APP_ORIGIN: string;
      ACCOUNTS_URL: string;
      VAPID_PRIVATE_JWK: string;
      /** Only present under Vitest; see vitest.config.ts. */
      TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    }
  }
}
