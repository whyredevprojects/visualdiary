import type { AccountsBindings, AuthUser } from "@workspace/accounts/server";
import type { Auth } from "./auth";
import type { Database } from "./db/client";

export type { AuthUser } from "@workspace/accounts/server";

/** Bindings and variables declared in wrangler.jsonc / .dev.vars. */
export interface Env extends AccountsBindings {
  /** This product's data AND the shared identity tables (it is the identity database). */
  DB: D1Database;
  ASSETS: Fetcher;
}

/** Per-request values set by middleware. */
export interface Variables {
  db: Database;
  auth: Auth;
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
      AUTH_RATE_LIMITER: RateLimit;
      BETTER_AUTH_SECRET: string;
      ALLOWED_EMAIL_DOMAINS: string;
      /** Only present under Vitest; see vitest.config.ts. */
      TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    }
  }
}
