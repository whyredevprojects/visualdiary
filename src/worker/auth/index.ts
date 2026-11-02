/**
 * Authentication via better-auth (https://better-auth.com).
 *
 * better-auth owns the users/sessions/accounts/verifications tables and every
 * route under /api/auth/*. The rest of the API only asks it "who is this?".
 * Adding Google/GitHub sign-in, magic links or password reset is a matter of
 * configuration here; see the README.
 */

import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { LIMITS } from "../../shared/domain";
import { createDatabase } from "../db/client";
import * as schema from "../db/schema";
import type { Env } from "../env";
import { hashPassword, verifyPassword } from "./password";

function allowedDomains(env: Env): string[] {
  return (env.ALLOWED_EMAIL_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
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

export function isEmailAllowed(email: string, domains: readonly string[]): boolean {
  if (domains.length === 0) return true;
  const domain = email.slice(email.lastIndexOf("@") + 1).toLowerCase();
  return domains.includes(domain);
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
      autoSignIn: true,
      // better-auth's default (scrypt) can exceed the Workers CPU budget;
      // PBKDF2 runs natively in WebCrypto.
      password: {
        hash: hashPassword,
        verify: ({ hash, password }) => verifyPassword(password, hash),
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      // A short-lived signed copy of the session in a cookie saves a D1
      // read on most requests.
      cookieCache: { enabled: true, maxAge: 5 * 60 },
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
          before: async (user) => {
            // NOTE: without email verification this is a soft filter: it
            // stops strangers signing up, not someone typing a colleague's
            // address. See README → "Email verification".
            if (!isEmailAllowed(user.email, domains)) {
              throw new APIError("FORBIDDEN", {
                message: "Sign-up is restricted to your organisation's email domain",
              });
            }
            return { data: { ...user, name: normalizeName(user.name), image: null } };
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
