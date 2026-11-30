import type { AccountsBindings, AuthUser } from "@workspace/accounts/server";
import type { Auth } from "./auth";
import type { Database } from "./db/client";

export type { AuthUser } from "@workspace/accounts/server";

/** Bindings and variables declared in wrangler.jsonc / .dev.vars. */
export interface Env extends AccountsBindings {
  /** Tidemark's own data. */
  DB: D1Database;
  /** The shared identity database (users, sessions); migrated by apps/sprint-diary. */
  ACCOUNTS_DB: D1Database;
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
      ACCOUNTS_DB: D1Database;
      AUTH_RATE_LIMITER: RateLimit;
      COACH_RATE_LIMITER: RateLimit;
      BETTER_AUTH_SECRET: string;
      BETTER_AUTH_URL: string;
      COACH_KEY_ENCRYPTION_KEY: string;
      VAPID_PRIVATE_JWK: string;
      /** Only present under Vitest; see vitest.config.ts. */
      TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
      TEST_ACCOUNTS_MIGRATIONS: import("cloudflare:test").D1Migration[];
    }
  }
}
