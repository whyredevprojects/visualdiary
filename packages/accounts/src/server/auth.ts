/**
 * The shared account system, built on better-auth (https://better-auth.com).
 *
 * Every product in this monorepo calls `createAccountsAuth` with the SAME
 * identity database, so one email + password (or magic link) works in all of
 * them. Each product runs its own better-auth instance on its own origin:
 * cookies are per domain, so you sign in once per product, but the user row,
 * password and sessions table are shared. Signing out everywhere or
 * resetting a password therefore ends sessions in every product.
 *
 * better-auth owns the users/sessions/accounts/verifications tables
 * (./schema.ts) and every route under /api/auth/*.
 */

import { waitUntil } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { magicLink } from "better-auth/plugins";
import { drizzle } from "drizzle-orm/d1";
import { type Email, type EmailBindings, sendEmail } from "./email";
import { type Branding, magicLinkEmail, passwordResetEmail } from "./email-templates";
import { hashPassword, verifyPassword } from "./password";
import * as schema from "./schema";

/** Shared limits for account fields. */
export const ACCOUNT_LIMITS = {
  nameMax: 80,
  passwordMin: 10,
  passwordMax: 200,
} as const;

/** The Worker bindings every product needs for accounts. */
export interface AccountsBindings extends EmailBindings {
  /** Secret: signs this product's session cookies (32+ random bytes). */
  BETTER_AUTH_SECRET: string;
  /** Public origin, e.g. https://diary.example.com. Recommended in production. */
  BETTER_AUTH_URL?: string;
  /** Comma-separated email domains allowed to sign up; empty = open signup. */
  ALLOWED_EMAIL_DOMAINS?: string;
  /** Throttles credential endpoints per IP (Workers Rate Limiting binding). */
  AUTH_RATE_LIMITER: RateLimit;
  /** Turnstile site key (public). Used only when the secret is set too. */
  TURNSTILE_SITE_KEY?: string;
  /** Secret: Turnstile secret key; enables the bot check when set. */
  TURNSTILE_SECRET_KEY?: string;
}

export interface AccountsOptions {
  /** The shared identity database (holds the tables in ./schema.ts). */
  db: D1Database;
  branding: Branding;
}

function allowedDomains(env: AccountsBindings): string[] {
  return (env.ALLOWED_EMAIL_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * A readable default name for accounts created by magic link, where nobody
 * typed one: "alice.moreau@acme.com" → "Alice Moreau".
 */
export function nameFromEmail(email: string): string {
  const local = email.slice(0, email.indexOf("@")) || email;
  // Drop all-digit parts ("jane.doe-1987" → "Jane Doe").
  const words = local.split(/[._+-]+/).filter((w) => w && !/^\d+$/.test(w));
  const name = words.map((w) => w[0]?.toUpperCase() + w.slice(1)).join(" ");
  return (name || local).slice(0, ACCOUNT_LIMITS.nameMax);
}

/** Trimmed display name, or an APIError when it is blank or too long. */
export function normalizeName(name: unknown): string {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (trimmed.length === 0 || trimmed.length > ACCOUNT_LIMITS.nameMax) {
    throw new APIError("BAD_REQUEST", {
      message: `Name must be 1–${ACCOUNT_LIMITS.nameMax} characters`,
    });
  }
  return trimmed;
}

/**
 * Cookies are `Secure` (and `__Secure-` prefixed) everywhere except when
 * the configured origin is explicitly plain http (local development).
 * better-auth would otherwise only enable this when BETTER_AUTH_URL is an
 * https URL or NODE_ENV is "production", which Workers doesn't set.
 */
export function secureCookiesFor(baseUrl: string | undefined): boolean {
  return !baseUrl?.startsWith("http://");
}

export const DOMAIN_RESTRICTED_MESSAGE =
  "Sign-up is restricted to your organisation's email domain";

/**
 * 400, not 403: better-auth turns a 403 from a create hook into a fake
 * success (its duplicate-email masking), hiding the reason from people
 * with the wrong address.
 */
function assertDomainAllowed(email: unknown, domains: readonly string[]): void {
  if (typeof email === "string" && !isEmailAllowed(email, domains)) {
    throw new APIError("BAD_REQUEST", { message: DOMAIN_RESTRICTED_MESSAGE });
  }
}

export function isEmailAllowed(email: string, domains: readonly string[]): boolean {
  if (domains.length === 0) return true;
  const domain = email.slice(email.lastIndexOf("@") + 1).toLowerCase();
  return domains.includes(domain);
}

/**
 * Sends after the response instead of awaiting it, so the response time of
 * "reset my password" doesn't reveal whether the account exists.
 */
function sendInBackground(env: AccountsBindings, email: Email): void {
  waitUntil(
    sendEmail(env, email).catch((error: unknown) => {
      console.error("Failed to send email", { subject: email.subject, error });
    }),
  );
}

/** better-auth signs session cookies with this; it must be long and random. */
export const MIN_SECRET_LENGTH = 32;

export class MissingAuthSecretError extends Error {
  constructor() {
    super(`BETTER_AUTH_SECRET must be set to at least ${MIN_SECRET_LENGTH} random characters`);
    this.name = "MissingAuthSecretError";
  }
}

export function createAccountsAuth(env: AccountsBindings, options: AccountsOptions) {
  // Without a secret, better-auth silently falls back to a public default
  // (it only refuses when NODE_ENV is "production", which Workers don't
  // set). Fail closed instead: e.g. a first deploy that ran before CI
  // created the secret answers 500 rather than signing cookies with a
  // well-known key.
  if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < MIN_SECRET_LENGTH) {
    throw new MissingAuthSecretError();
  }
  const domains = allowedDomains(env);
  const { branding } = options;
  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    // When unset, better-auth derives the base URL from each request.
    ...(env.BETTER_AUTH_URL ? { baseURL: env.BETTER_AUTH_URL } : {}),
    basePath: "/api/auth",
    database: drizzleAdapter(drizzle(options.db, { schema }), {
      provider: "sqlite",
      schema,
      usePlural: true,
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: ACCOUNT_LIMITS.passwordMin,
      maxPasswordLength: ACCOUNT_LIMITS.passwordMax,
      // With auto sign-in off, signing up with a taken email gets the same
      // response as a fresh one, so sign-up can't be used to discover who
      // has an account. The browser signs in right after signing up.
      // This also matters across products: "sign up" in a second product
      // with an existing account simply looks like it worked, and the
      // follow-up sign-in uses the existing password.
      autoSignIn: false,
      // better-auth's default (scrypt) can exceed the Workers CPU budget;
      // PBKDF2 runs natively in WebCrypto.
      password: {
        hash: hashPassword,
        verify: ({ hash, password }) => verifyPassword(password, hash),
      },
      resetPasswordTokenExpiresIn: 60 * 60,
      // A reset signs out every other device, in case the old password leaked.
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        sendInBackground(env, passwordResetEmail(branding, user.email, url));
      },
    },
    plugins: [
      magicLink({
        expiresIn: 15 * 60,
        // Only a hash of the token is stored, like session tokens.
        storeToken: "hashed",
        sendMagicLink: async ({ email, url }) => {
          sendInBackground(env, magicLinkEmail(branding, email, url));
        },
      }),
    ],
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      // No cookie cache: it would keep accepting a revoked session (sign-out
      // elsewhere, password reset) for its whole lifetime. Checking D1 on
      // each request is one indexed read.
      cookieCache: { enabled: false },
    },
    // better-auth's limiter keeps state in isolate memory, which doesn't hold
    // on Workers. Credential routes are throttled by the Workers Rate
    // Limiting binding instead (see middleware.ts).
    rateLimit: { enabled: false },
    advanced: { useSecureCookies: secureCookiesFor(env.BETTER_AUTH_URL) },
    // better-auth validates emails and passwords; display names and avatars
    // are ours to police (the browser-side zod schema can be bypassed).
    databaseHooks: {
      user: {
        create: {
          before: async (user, ctx) => {
            // NOTE: without email verification this is a soft filter: it
            // stops strangers signing up, not someone typing a colleague's
            // address.
            // Backstop: hooks.before already checked sign-up and magic-link
            // requests; this covers any other way a user gets created.
            assertDomainAllowed(user.email, domains);
            // Magic-link sign-ups arrive without a name; every other sign-up
            // must supply one.
            const viaMagicLink = ctx?.path?.startsWith("/magic-link") ?? false;
            const name = viaMagicLink && !user.name?.trim() ? nameFromEmail(user.email) : user.name;
            return { data: { ...user, name: normalizeName(name), image: null } };
          },
        },
        update: {
          before: async (data) => {
            if ("image" in data && data.image != null) {
              throw new APIError("BAD_REQUEST", { message: "Profile images are not supported" });
            }
            if ("name" in data && data.name !== undefined) {
              return { data: { ...data, name: normalizeName(data.name) } };
            }
            return { data };
          },
        },
      },
    },
    // Validate input *before* better-auth looks the email up. Its duplicate
    // masking echoes the request back for existing emails, so any check that
    // only runs on creation (the databaseHooks above) would answer existing
    // and new emails differently and reveal which accounts exist.
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const body = ctx.body as Record<string, unknown> | undefined;
        if (ctx.path === "/sign-up/email" && body) {
          assertDomainAllowed(body.email, domains);
          if (body.image != null) {
            throw new APIError("BAD_REQUEST", { message: "Profile images are not supported" });
          }
          return { context: { body: { ...body, name: normalizeName(body.name) } } };
        }
        // Don't email links to addresses that could never sign up. Password
        // sign-in is checked too: accounts are shared across products, so an
        // account created on a product with an open sign-up must not get
        // into one restricted to certain domains.
        if ((ctx.path === "/sign-in/magic-link" || ctx.path === "/sign-in/email") && body) {
          assertDomainAllowed(body.email, domains);
        }
        return undefined;
      }),
    },
    telemetry: { enabled: false },
  });
}

export type AccountsAuth = ReturnType<typeof createAccountsAuth>;

/**
 * One auth instance per isolate and env object: `env` is stable for the
 * isolate's lifetime, and tests that pass a modified env get their own.
 */
export function memoizedAuth<E extends AccountsBindings>(
  build: (env: E) => AccountsAuth,
): (env: E) => AccountsAuth {
  const instances = new WeakMap<E, AccountsAuth>();
  return (env) => {
    let auth = instances.get(env);
    if (!auth) {
      auth = build(env);
      instances.set(env, auth);
    }
    return auth;
  };
}
