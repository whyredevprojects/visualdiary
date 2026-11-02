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
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if (!isEmailAllowed(user.email, domains)) {
              throw new APIError("FORBIDDEN", {
                message: "Sign-up is restricted to your organisation's email domain",
              });
            }
            return { data: user };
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
