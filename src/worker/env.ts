import type { Auth } from "./auth";
import type { Database } from "./db/client";

/** Bindings and variables declared in wrangler.jsonc / .dev.vars. */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  AUTH_RATE_LIMITER: RateLimit;
  /** Secret: `wrangler secret put BETTER_AUTH_SECRET` (32+ random bytes). */
  BETTER_AUTH_SECRET: string;
  /** Public origin, e.g. https://diary.example.com. Optional. */
  BETTER_AUTH_URL?: string;
  /** Comma-separated email domains allowed to sign up; empty = open signup. */
  ALLOWED_EMAIL_DOMAINS?: string;
  /** Secret: Resend API key for password-reset and sign-in emails. */
  RESEND_API_KEY?: string;
  /** Sender, e.g. "Visual Diary <diary@example.com>" (a Resend-verified domain). */
  EMAIL_FROM?: string;
  /** Turnstile site key (public). Used only when the secret is set too. */
  TURNSTILE_SITE_KEY?: string;
  /** Secret: Turnstile secret key; enables the bot check when set. */
  TURNSTILE_SECRET_KEY?: string;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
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
