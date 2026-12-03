import type { AccountsAppBindings, AuthUser } from "@workspace/accounts/app";
import type { Database } from "./db/client";

export type { AuthUser } from "@workspace/accounts/app";

/** Bindings and variables declared in wrangler.jsonc / .dev.vars. */
export interface Env extends AccountsAppBindings {
  /**
   * This product's data. Until the identity split (central-login plan, M7)
   * it is also the identity database the accounts Worker binds; Sprint Diary
   * itself only ever touches `users`, its projection (middleware.ts).
   */
  DB: D1Database;
  ASSETS: Fetcher;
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
      /** Only present under Vitest; see vitest.config.ts. */
      TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    }
  }
}
