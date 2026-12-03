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
import { confirmLinkUrl } from "./confirm-link";
import { type Email, type EmailBindings, sendEmail } from "./email";
import { type Branding, signInEmail } from "./email-templates";
import {
  blankProviderTokens,
  GOOGLE_EMAIL_NOT_VERIFIED_CODE,
  type GoogleBindings,
  googleConfigured,
  googleEndpointsPlugin,
  googleProviderOptions,
} from "./google";
import {
  type PasskeyBindings,
  passkeyConfig,
  passkeyPlugin,
  passkeysEnabled,
  SESSION_FRESH_AGE,
} from "./passkeys";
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
 * Wrong codes allowed per email address across resends, within
 * GUESS_WINDOW. Asking for a new email resets a code's own 5 attempts, so
 * without this cap each resend would buy an attacker 5 more guesses.
 */
export const SIGN_IN_GUESS_CAP = 15;
/** Seconds the per-address guess count lives, from the first wrong code. */
export const GUESS_WINDOW = 60 * 60;
/** Sign-in emails sent to one address per SEND_WINDOW; more are dropped. */
export const SIGN_IN_SEND_CAP = 5;
/** Seconds the per-address send count lives, from the first email. */
export const SEND_WINDOW = 15 * 60;

/** Verification row counting wrong codes for an address. */
export const signInGuessesIdentifier = (email: string) => `sign-in-guesses-${email.toLowerCase()}`;
/** Verification row counting sign-in emails sent to an address. */
export const signInSendsIdentifier = (email: string) => `sign-in-sends-${email.toLowerCase()}`;

/**
 * better-auth endpoints we don't use (names checked against better-auth
 * 1.7.15). accountsRoutes() only forwards an allowlist anyway; this also
 * keeps them shut if `auth.handler` is ever mounted directly. Server-side
 * `auth.api.*` calls are unaffected. better-auth matches these exactly, so
 * parameterised routes (e.g. GET /reset-password/:token) rely on the
 * allowlist alone.
 */
export const DISABLED_AUTH_PATHS = [
  // Passwords.
  "/sign-up/email",
  "/sign-in/email",
  "/request-password-reset",
  "/reset-password",
  "/change-password",
  "/verify-password",
  // Account changes and email verification we don't offer.
  "/change-email",
  "/delete-user",
  "/delete-user/callback",
  "/send-verification-email",
  "/verify-email",
  // Social sign-in and linked accounts. Google (M6) is reached only through
  // the login origin's own routes (src/central/google.ts), which call these
  // through auth.api with server-built callback URLs. The OAuth callback
  // (/callback/:id) is forwarded only when Google is configured.
  "/sign-in/social",
  "/link-social",
  "/unlink-account",
  "/list-accounts",
  "/account-info",
  "/get-access-token",
  "/refresh-token",
  "/update-session",
  // The email-otp plugin's extras: codes only come from sendMagicLink.
  // A GET that consumes the link token: link scanners would burn it. The
  // confirm page's POST /auth/confirm-link calls auth.api.magicLinkVerify.
  "/magic-link/verify",
  "/email-otp/send-verification-otp",
  "/email-otp/check-verification-otp",
  "/email-otp/verify-email",
  "/email-otp/request-password-reset",
  "/email-otp/reset-password",
  "/forget-password/email-otp",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
  // Passkeys: the login origin's routes (src/central/passkeys.ts) call these
  // through auth.api, with their own checks around them. Never directly:
  // verify-authentication would hand page scripts the session token, and
  // verify-registration would accept `createSession`.
  "/passkey/generate-register-options",
  "/passkey/generate-authenticate-options",
  "/passkey/verify-registration",
  "/passkey/verify-authentication",
  "/passkey/list-user-passkeys",
  "/passkey/update-passkey",
  "/passkey/delete-passkey",
];

/** better-auth's internal adapter, as hooks and plugin callbacks see it. */
export type InternalAdapter = Parameters<
  Parameters<typeof createAuthMiddleware>[0]
>[0]["context"]["internalAdapter"];

/**
 * A count kept in a verification row (`value` is the number) that expires
 * `windowSeconds` after it was first incremented. Not atomic: concurrent
 * requests can undercount by a few, which is fine for an abuse cap.
 */
async function readCount(adapter: InternalAdapter, identifier: string): Promise<number> {
  const row = await adapter.findVerificationValue(identifier);
  if (!row || row.expiresAt < new Date()) return 0;
  return Number.parseInt(row.value, 10) || 0;
}

async function incrementCount(
  adapter: InternalAdapter,
  identifier: string,
  windowSeconds: number,
): Promise<number> {
  const row = await adapter.findVerificationValue(identifier);
  if (row && row.expiresAt >= new Date()) {
    const next = (Number.parseInt(row.value, 10) || 0) + 1;
    await adapter.updateVerificationByIdentifier(identifier, { value: String(next) });
    return next;
  }
  if (row) await adapter.deleteVerificationByIdentifier(identifier);
  await adapter.createVerificationValue({
    identifier,
    value: "1",
    expiresAt: new Date(Date.now() + windowSeconds * 1000),
  });
  return 1;
}

const tooManyGuesses = () =>
  new APIError("FORBIDDEN", {
    code: "TOO_MANY_ATTEMPTS",
    message: "Too many wrong codes for this address. Use the link in the email, or try later.",
  });

/** Requests that prove control of the mailbox (and may create the user). */
const EMAIL_PROOF_PATHS = new Set(["/magic-link/verify", "/sign-in/email-otp"]);

/** better-auth's OAuth callback endpoint (`/callback/google`), as hooks see its path. */
export const OAUTH_CALLBACK_PATH = "/callback/:id";

/** Requests that name an email address to sign in as. */
const SIGN_IN_PATHS = new Set(["/sign-in/magic-link", "/sign-in/email-otp"]);

/** The Worker bindings every product needs for accounts. */
export interface AccountsBindings extends EmailBindings, PasskeyBindings, GoogleBindings {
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
  /**
   * Central login only: the registrable domain the session cookie is set
   * for (`deskdrawer.work`), so every app subdomain receives it. Unset
   * locally: the cookie is then host-only on localhost, which every dev
   * port shares.
   */
  COOKIE_DOMAIN?: string;
}

/**
 * Central login's part in sending a sign-in link (src/central): the email's
 * branding, from the request's `metadata`, and storing where the link leads.
 */
export type SignInLinkHook = (link: {
  token: string;
  metadata: Record<string, unknown> | undefined;
  adapter: InternalAdapter;
  expiresAt: Date;
}) => Promise<Branding>;

/**
 * Central login: a provider account (Google) was just linked to an account
 * that already existed (never called for an account created by that sign-in).
 */
export type AccountLinkedHook = (linked: {
  user: { id: string; email: string };
  providerId: string;
  /** The address the provider reported for its account. */
  providerEmail: string | null;
}) => void;

export type AccountsOptions = {
  /** The shared identity database (holds the tables in ./schema.ts). */
  db: D1Database;
} & (
  | {
      /** A product's own sign-in (before its central-login cutover). */
      branding: Branding;
      central?: undefined;
      rpName?: undefined;
    }
  | {
      /**
       * Central login (apps/accounts, via src/central): the suite-wide
       * `deskdrawer.*` session cookie (on COOKIE_DOMAIN when set), each
       * sign-in email branded and routed by this hook, and passkeys.
       */
      central: SignInLinkHook;
      /** The name passkey managers show for the account (the suite's). */
      rpName: string;
      /** Tells the account owner about a new linked sign-in method. */
      onAccountLinked?: AccountLinkedHook;
      branding?: undefined;
    }
);

/** The cookie prefix of the central session (`__Secure-deskdrawer.session_token`). */
export const CENTRAL_COOKIE_PREFIX = "deskdrawer";

/** ALLOWED_EMAIL_DOMAINS as a list; empty means open sign-up. */
export function allowedDomains(env: Pick<AccountsBindings, "ALLOWED_EMAIL_DOMAINS">): string[] {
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
/** Also what better-auth puts in `?error=` when the create hook refuses. */
export const DOMAIN_RESTRICTED_CODE = "domain_restricted";

/**
 * 400 with a clear message, so people with the wrong address learn why
 * (better-auth would turn a 403 from a create hook into a fake success).
 */
function assertDomainAllowed(email: unknown, domains: readonly string[]): void {
  if (typeof email === "string" && !isEmailAllowed(email, domains)) {
    throw new APIError("BAD_REQUEST", {
      code: DOMAIN_RESTRICTED_CODE,
      message: DOMAIN_RESTRICTED_MESSAGE,
    });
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
export function sendInBackground(env: AccountsBindings, email: Email): void {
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
  const central = options.central;
  // Passkey ceremonies run only on the login origin. Validated up front, so
  // a bad RP ID fails the deploy's first request instead of binding
  // passkeys to the wrong one. (No BETTER_AUTH_URL, no passkeys.)
  const passkeys = central && passkeysEnabled(env) ? passkeyConfig(env) : null;
  // Google (M6), only on the login origin and only with both secrets set.
  const google = !!central && googleConfigured(env);
  const googleEndpoints = google ? googleEndpointsPlugin(env) : null;
  // Requests that created a user: their provider account isn't a new link.
  const creatingUser = new WeakSet<object>();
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
        sendMagicLink: async ({ email, url, token, metadata }, ctx) => {
          if (!ctx) throw new Error("sendMagicLink needs the endpoint context");
          const adapter = ctx.context.internalAdapter;
          const address = email.toLowerCase();
          // At most SIGN_IN_SEND_CAP emails per address per window. Beyond
          // that, nothing is sent (and no code issued), but the response is
          // unchanged, so the cap reveals nothing about the address.
          const sends = signInSendsIdentifier(address);
          if ((await readCount(adapter, sends)) >= SIGN_IN_SEND_CAP) return;
          await incrementCount(adapter, sends, SEND_WINDOW);
          // A resend replaces the previous code (and its attempt count).
          // Earlier links stay valid until they expire.
          await adapter.deleteVerificationByIdentifier(signInCodeIdentifier(address));
          // After too many wrong codes for this address, the email carries
          // only the link (which can't be guessed) until the window ends.
          const locked =
            (await readCount(adapter, signInGuessesIdentifier(address))) >= SIGN_IN_GUESS_CAP;
          const code = locked
            ? null
            : await auth.api.createVerificationOTP({ body: { email: address, type: "sign-in" } });
          // Not better-auth's own GET-consumes link (`url`): our confirm page,
          // on the same origin, which signs in only when its button is pressed.
          const link = confirmLinkUrl(new URL(url).origin, token);
          const branding = options.central
            ? await options.central({
                token,
                metadata,
                adapter,
                expiresAt: new Date(Date.now() + SIGN_IN_TTL * 1000),
              })
            : options.branding;
          const message = signInEmail(branding, address, link, code);
          sendInBackground(env, central ? { ...message, fromName: branding.productName } : message);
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
      // Always registered (the auth type includes its endpoints); without a
      // config (a product's own sign-in) it refuses every ceremony.
      passkeyPlugin(passkeys, {
        rpName: options.rpName ?? options.branding?.productName ?? "Accounts",
        db: options.db,
        domains,
      }),
      ...(googleEndpoints ? [googleEndpoints] : []),
    ],
    ...(google ? { socialProviders: { google: googleProviderOptions(env) } } : {}),
    account: {
      accountLinking: {
        // A Google sign-in whose address matches an existing account links
        // to it only when Google says the address is verified (Google is not
        // a trusted provider, so better-auth checks email_verified). The
        // account page's explicit "Connect" may link a Google account with
        // a different address; it needs a fresh session (src/central/google.ts).
        enabled: true,
        allowDifferentEmails: true,
        updateUserInfoOnLink: false,
      },
      additionalFields: {
        // accounts.email: the provider's address, for the account page.
        email: { type: "string", required: false },
      },
    },
    user: {
      // Every OAuth identity (Google) is checked at sign-up, link and each
      // sign-in, before any user or session exists: Google must have verified
      // the address, and it must be in ALLOWED_EMAIL_DOMAINS. Unverified comes
      // first, so its answer never depends on the domain or on whether the
      // address has an account (an unverified address matching an account is
      // refused by better-auth as "account not linked", reported the same way).
      validateUserInfo: ({ user, source }) => {
        if (source.method !== "oauth") return;
        if (user.emailVerified !== true) {
          return {
            error: GOOGLE_EMAIL_NOT_VERIFIED_CODE,
            errorDescription: "The provider hasn't verified this address",
          };
        }
        if (typeof user.email !== "string" || !isEmailAllowed(user.email, domains)) {
          return { error: DOMAIN_RESTRICTED_CODE, errorDescription: DOMAIN_RESTRICTED_MESSAGE };
        }
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      // Adding a passkey needs a session at most this old (better-auth's
      // freshSessionMiddleware); older ones confirm by email code first.
      freshAge: SESSION_FRESH_AGE,
      // No cookie cache: it would keep accepting a revoked session (sign-out
      // elsewhere) for its whole lifetime. Checking D1 on each request is
      // one indexed read.
      cookieCache: { enabled: false },
    },
    // better-auth's limiter keeps state in isolate memory, which doesn't hold
    // on Workers. Sign-in routes are throttled by the Workers Rate Limiting
    // binding instead (see middleware.ts).
    rateLimit: { enabled: false },
    advanced: {
      useSecureCookies: secureCookiesFor(env.BETTER_AUTH_URL),
      ...(central ? { cookiePrefix: CENTRAL_COOKIE_PREFIX } : {}),
      ...(central && env.COOKIE_DOMAIN
        ? { crossSubDomainCookies: { enabled: true, domain: env.COOKIE_DOMAIN } }
        : {}),
    },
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
            let name = provedEmail && !user.name?.trim() ? nameFromEmail(user.email) : user.name;
            // A Google account brings its own name; it's cut to our limit,
            // and an empty one falls back like an email sign-in's.
            if (ctx?.path === OAUTH_CALLBACK_PATH) {
              name =
                user.name?.trim().slice(0, ACCOUNT_LIMITS.nameMax) || nameFromEmail(user.email);
            }
            return { data: { ...user, name: normalizeName(name), image: null } };
          },
          after: async (_user, ctx) => {
            if (ctx) creatingUser.add(ctx);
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
      // Provider tokens are never kept: nothing uses Google's APIs later.
      account: {
        create: {
          before: async (account) => ({ data: blankProviderTokens(account) }),
          after: async (account, ctx) => {
            const notify = "onAccountLinked" in options ? options.onAccountLinked : undefined;
            if (!notify || !ctx || creatingUser.has(ctx)) return;
            const user = await ctx.context.internalAdapter.findUserById(account.userId);
            if (!user) return;
            const providerEmail = (account as { email?: unknown }).email;
            notify({
              user: { id: user.id, email: user.email },
              providerId: account.providerId,
              providerEmail: typeof providerEmail === "string" ? providerEmail : null,
            });
          },
        },
        update: { before: async (account) => ({ data: blankProviderTokens(account) }) },
      },
      session: {
        create: {
          // Backstop for an OAuth sign-in into an existing account whose own
          // address (not the provider's) is outside ALLOWED_EMAIL_DOMAINS.
          before: async (session, ctx) => {
            if (ctx?.path !== OAUTH_CALLBACK_PATH || domains.length === 0) return;
            const found = await ctx.context.internalAdapter.findUserById(session.userId);
            assertDomainAllowed(found?.email ?? "", domains);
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
        const email = typeof body.email === "string" ? body.email.toLowerCase() : undefined;
        if (
          ctx.path === "/sign-in/email-otp" &&
          email &&
          (await readCount(ctx.context.internalAdapter, signInGuessesIdentifier(email))) >=
            SIGN_IN_GUESS_CAP
        ) {
          throw tooManyGuesses();
        }
        // better-auth merges what we return over the original body (keys we
        // leave out are kept), so this can only override values, not drop
        // them. The name and image a new account ends up with are enforced
        // in databaseHooks.user.create.before; a blank name falls back to
        // nameFromEmail there.
        const next: Record<string, unknown> = {};
        // Codes are stored per lower-cased address; links must match them.
        if (email) next.email = email;
        if (typeof body.name === "string" && body.name.trim()) {
          next.name = normalizeName(body.name);
        }
        return { context: { body: next } };
      }),
      // Count wrong codes per address across resends (see SIGN_IN_GUESS_CAP);
      // a successful sign-in clears the count. The link and the code are
      // independent: each works once until it expires, and using one leaves
      // the other alone (mail scanners that open links mustn't burn the code).
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/email-otp") return;
        const body = ctx.body as Record<string, unknown> | undefined;
        if (typeof body?.email !== "string") return;
        const guesses = signInGuessesIdentifier(body.email);
        const adapter = ctx.context.internalAdapter;
        if (ctx.context.newSession) {
          await adapter.deleteVerificationByIdentifier(guesses);
          return;
        }
        const returned = ctx.context.returned as { body?: { code?: string } } | undefined;
        // Count a wrong code only when this address really has a code
        // outstanding: better-auth re-stores the code (attempts + 1) after a
        // wrong guess, and stores nothing when there was no code to check.
        // So nobody can lock out an address that never asked for a code.
        // (Anyone can still lock out an address that did, for an hour, by
        // guessing 15 times; its emails then carry only the link.)
        if (
          returned?.body?.code === "INVALID_OTP" &&
          (await adapter.findVerificationValue(signInCodeIdentifier(body.email)))
        ) {
          await incrementCount(adapter, guesses, GUESS_WINDOW);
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
