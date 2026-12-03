import type { AccountsAppBindings, AuthUser } from "@workspace/accounts/app";
import type { Database } from "./db/client";

export type { AuthUser } from "@workspace/accounts/app";

/** Bindings and variables declared in wrangler.jsonc / .dev.vars. */
export interface Env extends AccountsAppBindings {
  /** Tidemark's own data. Users live in the accounts service; rows reference them by id. */
  DB: D1Database;
  /** Throttles AI coach calls per user. */
  COACH_RATE_LIMITER: RateLimit;
  /** Secret: base64 of 32 random bytes; wraps users' Anthropic keys. */
  COACH_KEY_ENCRYPTION_KEY?: string;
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
      COACH_RATE_LIMITER: RateLimit;
      APP_ORIGIN: string;
      ACCOUNTS_URL: string;
      COACH_KEY_ENCRYPTION_KEY: string;
      VAPID_PRIVATE_JWK: string;
      /** Only present under Vitest; see vitest.config.ts. */
      TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    }
  }
}
