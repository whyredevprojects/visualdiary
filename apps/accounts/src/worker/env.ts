import type { AccountsBindings, AccountsEnv } from "@workspace/accounts/server";

/** Bindings and variables declared in wrangler.jsonc / .dev.vars. */
export interface Env extends AccountsBindings {
  /** The identity database (Sprint Diary's `visualdiary` until M7). */
  DB: D1Database;
}

export interface AppEnv {
  Bindings: Env;
  Variables: AccountsEnv["Variables"];
}

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      AUTH_RATE_LIMITER: RateLimit;
      PASSKEY_RATE_LIMITER: RateLimit;
      BETTER_AUTH_SECRET: string;
      BETTER_AUTH_URL: string;
      COOKIE_DOMAIN: string;
      PASSKEY_RP_ID: string;
      ALLOWED_EMAIL_DOMAINS: string;
      /** Only present under Vitest; see vitest.config.ts. */
      TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
      FAKE_ACCOUNTS: import("@workspace/accounts/service").FakeAccountsApi;
    }
  }
}
