/**
 * Authentication via better-auth (https://better-auth.com).
 *
 * better-auth owns the users/sessions/accounts/verifications tables and every
 * route under /api/auth/*. The rest of the API only asks it "who is this?".
 * Adding Google/GitHub sign-in, magic links or password reset is a matter of
 * configuration here; see the README.
 */

import { waitUntil } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { magicLink } from "better-auth/plugins";
import { LIMITS } from "../../shared/domain";
import { createDatabase } from "../db/client";
import * as schema from "../db/schema";
import { type Email, sendEmail } from "../email/send";
import { magicLinkEmail, passwordResetEmail } from "../email/templates";
import type { Env } from "../env";
import { hashPassword, verifyPassword } from "./password";

function allowedDomains(env: Env): string[] {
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
  return (name || local).slice(0, LIMITS.nameMax);
}

/** Trimmed display name, or an APIError when it is blank or too long. */
export function normalizeName(name: unknown): string {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (trimmed.length === 0 || trimmed.length > LIMITS.nameMax) {
    throw new APIError("BAD_REQUEST", {
      message: `Name must be 1–${LIMITS.nameMax} characters`,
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
function sendInBackground(env: Env, email: Email): void {
  waitUntil(
    sendEmail(env, email).catch((error: unknown) => {
      console.error("Failed to send email", { subject: email.subject, error });
    }),
  );
}

function buildAuth(env: Env) {
  const domains = allowedDomains(env);
  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    // When unset, better-auth derives the base URL from each request.
    ...(env.BETTER_AUTH_URL ? { baseURL: env.BETTER_AUTH_URL } : {}),
    basePath: "/api/auth",
    database: drizzleAdapter(createDatabase(env.DB), {
      provider: "sqlite",
      schema,
      usePlural: true,
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 200,
      // With auto sign-in off, signing up with a taken email gets the same
      // response as a fresh one, so sign-up can't be used to discover who
      // has an account. The browser signs in right after signing up.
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
        sendInBackground(env, passwordResetEmail(user.email, url));
      },
    },
    plugins: [
      magicLink({
        expiresIn: 15 * 60,
        // Only a hash of the token is stored, like session tokens.
        storeToken: "hashed",
        sendMagicLink: async ({ email, url }) => {
          sendInBackground(env, magicLinkEmail(email, url));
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
            // address. See README → "Email verification".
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
    // only runs on creation (the databaseHooks below) would answer existing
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
        // Don't email links to addresses that could never sign up.
        if (ctx.path === "/sign-in/magic-link" && body) assertDomainAllowed(body.email, domains);
        return undefined;
      }),
    },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof buildAuth>;

// One instance per isolate: `env` is stable for the isolate's lifetime.
const instances = new WeakMap<Env, Auth>();
export function getAuth(env: Env): Auth {
  let auth = instances.get(env);
  if (!auth) {
    auth = buildAuth(env);
    instances.set(env, auth);
  }
  return auth;
}
