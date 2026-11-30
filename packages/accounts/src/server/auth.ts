/**
 * The shared account system, built on better-auth (https://better-auth.com).
 *
 * Sign-in is passwordless: one email carries both a magic link and a
 * 6-digit code, and either one signs you in (creating the account the first
 * time). Every product in this monorepo calls `createAccountsAuth` with the
 * SAME identity database, so an email address is the same account in all of
 * them. Each product runs its own better-auth instance on its own origin:
 * cookies are per domain, so you sign in once per product, but the user row
 * and sessions table are shared. Signing out everywhere therefore ends
 * sessions in every product.
 *
 * better-auth owns the users/sessions/accounts/verifications tables
 * (./schema.ts) and every route under /api/auth/*.
 */

import { waitUntil } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { emailOTP, magicLink } from "better-auth/plugins";
import { drizzle } from "drizzle-orm/d1";
import { type Email, type EmailBindings, sendEmail } from "./email";
import { type Branding, signInEmail } from "./email-templates";
import * as schema from "./schema";

/** Shared limits for account fields. */
export const ACCOUNT_LIMITS = {
  nameMax: 80,
} as const;

/** How long the emailed link and code stay valid, in seconds. */
export const SIGN_IN_TTL = 15 * 60;

/** Wrong guesses a code survives; after that even the right code fails. */
export const SIGN_IN_CODE_ATTEMPTS = 5;

/**
 * Where better-auth's email-otp plugin keeps a sign-in code:
 * `${type}-otp-${email}` (toOTPIdentifier in better-auth 1.7).
 */
export const signInCodeIdentifier = (email: string) => `sign-in-otp-${email.toLowerCase()}`;

/**
 * better-auth endpoints we don't use. accountsRoutes() only forwards an
 * allowlist anyway; this also keeps them shut if `auth.handler` is ever
 * mounted directly. Server-side `auth.api.*` calls are unaffected.
 */
export const DISABLED_AUTH_PATHS = [
  "/sign-up/email",
  "/sign-in/email",
  "/request-password-reset",
  "/reset-password",
  "/change-password",
  "/set-password",
  "/verify-password",
  "/email-otp/send-verification-otp",
  "/email-otp/check-verification-otp",
  "/email-otp/verify-email",
  "/email-otp/request-password-reset",
  "/email-otp/reset-password",
  "/forget-password/email-otp",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
];

/** Requests that prove control of the mailbox (and may create the user). */
const EMAIL_PROOF_PATHS = new Set(["/magic-link/verify", "/sign-in/email-otp"]);

/** Requests that name an email address to sign in as. */
const SIGN_IN_PATHS = new Set(["/sign-in/magic-link", "/sign-in/email-otp"]);

/** The Worker bindings every product needs for accounts. */
export interface AccountsBindings extends EmailBindings {
  /** Secret: signs this product's session cookies (32+ random bytes). */
  BETTER_AUTH_SECRET: string;
  /** Public origin, e.g. https://diary.example.com. Recommended in production. */
  BETTER_AUTH_URL?: string;
  /** Comma-separated email domains allowed to sign up; empty = open signup. */
  ALLOWED_EMAIL_DOMAINS?: string;
  /** Throttles sign-in endpoints per IP (Workers Rate Limiting binding). */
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
 * A readable default name for accounts created without one (nobody types a
 * name on the sign-in page): "alice.moreau@acme.com" → "Alice Moreau".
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
 * 400 with a clear message, so people with the wrong address learn why
 * (better-auth would turn a 403 from a create hook into a fake success).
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
 * Sends after the response instead of awaiting it, so a slow email provider
 * doesn't hold up the sign-in form or reveal anything by its timing.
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
  const auth = betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    // When unset, better-auth derives the base URL from each request.
    ...(env.BETTER_AUTH_URL ? { baseURL: env.BETTER_AUTH_URL } : {}),
    basePath: "/api/auth",
    database: drizzleAdapter(drizzle(options.db, { schema }), {
      provider: "sqlite",
      schema,
      usePlural: true,
    }),
    disabledPaths: DISABLED_AUTH_PATHS,
    plugins: [
      // POST /sign-in/magic-link sends ONE email holding both a link and a
      // code. Either signs in an existing account or creates a new one, so
      // there is no separate sign-up, and the answer is the same whether or
      // not the email has an account.
      magicLink({
        expiresIn: SIGN_IN_TTL,
        // Only a hash of the token is stored, like session tokens.
        storeToken: "hashed",
        sendMagicLink: async ({ email, url }, ctx) => {
          const address = email.toLowerCase();
          // A resend replaces the previous code (and its attempt count).
          // Earlier links stay valid until they expire.
          await ctx?.context.internalAdapter.deleteVerificationByIdentifier(
            signInCodeIdentifier(address),
          );
          const code = await auth.api.createVerificationOTP({
            body: { email: address, type: "sign-in" },
          });
          sendInBackground(env, signInEmail(branding, address, url, code));
        },
      }),
      // POST /sign-in/email-otp checks the code from that email.
      emailOTP({
        otpLength: 6,
        expiresIn: SIGN_IN_TTL,
        // Like the link token, only a hash of the code is stored.
        storeOTP: "hashed",
        allowedAttempts: SIGN_IN_CODE_ATTEMPTS,
        disableSignUp: false,
        // Codes are only issued by sendMagicLink above; the plugin's own
        // send endpoint is disabled, so this never runs.
        sendVerificationOTP: async () => {
          throw new APIError("NOT_FOUND");
        },
      }),
    ],
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      // No cookie cache: it would keep accepting a revoked session (sign-out
      // elsewhere) for its whole lifetime. Checking D1 on each request is
      // one indexed read.
      cookieCache: { enabled: false },
    },
    // better-auth's limiter keeps state in isolate memory, which doesn't hold
    // on Workers. Sign-in routes are throttled by the Workers Rate Limiting
    // binding instead (see middleware.ts).
    rateLimit: { enabled: false },
    advanced: { useSecureCookies: secureCookiesFor(env.BETTER_AUTH_URL) },
    // better-auth validates emails; display names and avatars are ours to
    // police (the browser-side zod schema can be bypassed).
    databaseHooks: {
      user: {
        create: {
          before: async (user, ctx) => {
            // Backstop: hooks.before already checked the sign-in requests;
            // this covers any other way a user gets created.
            assertDomainAllowed(user.email, domains);
            // Accounts created by link or code may arrive without a name.
            const provedEmail = EMAIL_PROOF_PATHS.has(ctx?.path ?? "");
            const name = provedEmail && !user.name?.trim() ? nameFromEmail(user.email) : user.name;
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
    hooks: {
      // Validate input before better-auth issues a link or checks a code, so
      // existing and new emails get the same answer.
      before: createAuthMiddleware(async (ctx) => {
        const body = ctx.body as Record<string, unknown> | undefined;
        if (!SIGN_IN_PATHS.has(ctx.path) || !body) return undefined;
        // Don't email addresses that could never sign in, and don't accept
        // their codes: accounts are shared across products, so an account
        // created on a product with an open sign-up must not get into one
        // restricted to certain domains.
        assertDomainAllowed(body.email, domains);
        const { name, image: _image, ...rest } = body;
        const next: Record<string, unknown> = { ...rest };
        // Codes are stored per lower-cased address; links must match them.
        if (typeof body.email === "string") next.email = body.email.toLowerCase();
        // The name only matters when this creates the account. A blank one
        // falls back to nameFromEmail (see databaseHooks).
        if (typeof name === "string" && name.trim()) next.name = normalizeName(name);
        return { context: { body: next } };
      }),
      // Using the link also uses up the code from the same email. (Using the
      // code leaves the link working until it expires: better-auth keys the
      // link by its token, which can't be found from the email address.)
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/magic-link/verify") return;
        const email = ctx.context.newSession?.user.email;
        if (email) {
          await ctx.context.internalAdapter.deleteVerificationByIdentifier(
            signInCodeIdentifier(email),
          );
        }
      }),
    },
    telemetry: { enabled: false },
  });
  return auth;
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
