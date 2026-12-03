/**
 * Sign in with Google on the login origin (central-login plan, M6, 3.3).
 * Every route is 404 unless GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are
 * both set (src/server/google.ts has the provider).
 *
 * - `POST /sign-in/social { returnTo }`: the page names a destination, never
 *   a URL for better-auth. It is validated against the app registry here and
 *   the callback URLs are built from the validated value, so better-auth
 *   keeps only our own relative paths in its server-side state row; Google
 *   sees an opaque `state`. Answers `{ url }` (Google's consent page).
 * - `GET /callback/google`: better-auth checks the state row and cookie,
 *   exchanges the code (PKCE), reads the profile and signs in. Its redirect
 *   is then rewritten: success goes to the SPA's handoff (`/continue`, which
 *   leaves through /api/continue) with the destination validated again;
 *   any failure goes to `/login?error=<one of GOOGLE_ERRORS>` and keeps the
 *   validated destination. Nothing from Google's query string (its
 *   `error_description`, say) is ever passed on.
 * - The account page: `GET /google` (the linked Google account, if any),
 *   `POST /google/link` (needs a session under a day old, like adding a
 *   passkey), `POST /google/unlink` (always allowed: email sign-in remains).
 */

import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { type Context, Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { validateReturnTo } from "../apps";
import { HttpError, notFound } from "../server/errors";
import { GOOGLE_PROVIDER_ID, googleConfigured } from "../server/google";
import { authRateLimit } from "../server/middleware";
import { SESSION_FRESH_AGE } from "../server/passkeys";
import { appOrigin, assertSameOrigin } from "../server/routes";
import { accounts } from "../server/schema";
import { returnToOptions } from "./auth";
import { apiResponse, type CentralEnv } from "./passkeys";
import { normalizeError, verifiedUser } from "./routes";

/** What `/login?error=` and `/account?google_error=` can say after a Google round trip. */
export const GOOGLE_ERRORS = [
  /** The person cancelled on Google's page (`access_denied`). */
  "access_denied",
  /** Google hasn't verified the address (also: it matches an account but isn't verified). */
  "email_not_verified",
  /** Outside ALLOWED_EMAIL_DOMAINS. */
  "domain_restricted",
  /** Expired, replayed or started in another browser (state checks). */
  "google_expired",
  /** Connect: that Google account already signs in to another account. */
  "google_in_use",
  /** Anything else. */
  "google_failed",
] as const;
export type GoogleError = (typeof GOOGLE_ERRORS)[number];

/** better-auth's and Google's `?error=` codes, as the pages word them. */
export function googleError(code: string | null): GoogleError {
  switch (code) {
    case "access_denied":
      return "access_denied";
    // better-auth refuses an unverified address that matches an existing
    // account as "account not linked" before our check runs; both read the
    // same, so the answer doesn't tell whether the address has an account.
    case "email_not_verified":
    case "account_not_linked":
      return "email_not_verified";
    case "domain_restricted":
      return "domain_restricted";
    case "state_not_found":
    case "state_mismatch":
    case "state_invalid":
    case "state_security_mismatch":
    case "please_restart_the_process":
    case "invalid_callback_request":
    case "no_code":
      return "google_expired";
    case "account_already_linked_to_different_user":
      return "google_in_use";
    default:
      return "google_failed";
  }
}

/** The SPA's handoff after a Google sign-in (it may offer a passkey, design 3.4). */
export function googleHandoffPath(returnTo: string): string {
  return `/continue?return_to=${encodeURIComponent(returnTo)}&after=google`;
}

function loginErrorPath(error: GoogleError, returnTo: string | null): string {
  const params = new URLSearchParams();
  if (returnTo) params.set("return_to", returnTo);
  params.set("error", error);
  return `/login?${params}`;
}

/** Where the account page's Connect comes back to. */
const ACCOUNT_PATH = "/account";

const requireGoogle = createMiddleware<CentralEnv>(async (c, next) => {
  if (!googleConfigured(c.env)) throw notFound("Endpoint");
  await next();
});

function relayCookies(to: Headers, from: Response): void {
  for (const cookie of from.headers.getSetCookie()) to.append("Set-Cookie", cookie);
}

/**
 * Where a finished Google round trip goes. `res` is better-auth's callback
 * response; only its path and `error` are read, and the destination is
 * validated again against the registry.
 */
export function googleCallbackLocation(c: Context<CentralEnv>, res: Response): string {
  const options = returnToOptions(c.env);
  const origin = appOrigin(c);
  let target: URL | null = null;
  try {
    const location = res.headers.get("Location");
    target = location ? new URL(location, origin) : null;
  } catch {
    target = null;
  }
  const redirected = res.status >= 300 && res.status < 400 && target?.origin === origin;
  if (!redirected || !target) return loginErrorPath("google_failed", null);
  const error = target.searchParams.get("error");
  if (target.pathname === ACCOUNT_PATH) {
    return error
      ? `${ACCOUNT_PATH}?google_error=${googleError(error)}`
      : `${ACCOUNT_PATH}?google=connected`;
  }
  const destination = validateReturnTo(target.searchParams.get("return_to"), options);
  if (error || target.pathname !== "/continue") {
    return loginErrorPath(googleError(error), destination.valid ? destination.url : null);
  }
  return googleHandoffPath(destination.url);
}

/** The linked Google account, as the account page shows it. */
export interface GoogleAccountView {
  /** The address Google reported at the last sign-in or link; null if unknown. */
  email: string | null;
  /** Milliseconds since the epoch. */
  connectedAt: number;
}

export interface GoogleStatus {
  account: GoogleAccountView | null;
  /** False when connecting first needs an email code (session older than a day). */
  fresh: boolean;
}

async function sessionAge(c: Context<CentralEnv>): Promise<number> {
  const session = await c.var.auth.api.getSession({ headers: c.req.raw.headers });
  return Date.now() - new Date(session?.session.createdAt ?? 0).getTime();
}

async function linkedGoogle(c: Context<CentralEnv>, userId: string) {
  const [row] = await drizzle(c.env.DB)
    .select({ email: accounts.email, createdAt: accounts.createdAt })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.providerId, GOOGLE_PROVIDER_ID)))
    .limit(1);
  return row ?? null;
}

/** Mounted on the login origin's `/api/auth` (centralAccountsRoutes). */
export function googleRoutes() {
  return (
    new Hono<CentralEnv>()
      // Rate-limited with the other sign-in POSTs (/sign-in/*): each
      // request writes a state row.
      .post("/sign-in/social", requireGoogle, async (c) => {
        assertSameOrigin(c);
        const body = (await c.req.json().catch(() => null)) as {
          provider?: unknown;
          returnTo?: unknown;
        } | null;
        if (body?.provider !== undefined && body.provider !== GOOGLE_PROVIDER_ID) {
          throw notFound("Provider");
        }
        const returnTo = typeof body?.returnTo === "string" ? body.returnTo : null;
        const destination = validateReturnTo(returnTo, returnToOptions(c.env));
        const res = await apiResponse(() =>
          c.var.auth.api.signInSocial({
            body: {
              provider: GOOGLE_PROVIDER_ID,
              // Relative paths on this origin, built from the validated
              // destination; better-auth keeps them in its state row.
              callbackURL: googleHandoffPath(destination.url),
              errorCallbackURL: `/login?return_to=${encodeURIComponent(destination.url)}`,
              disableRedirect: true,
            },
            headers: c.req.raw.headers,
            asResponse: true,
          }),
        );
        c.header("Cache-Control", "no-store");
        if (!res.ok) return normalizeError(res);
        const { url } = (await res.json()) as { url?: string };
        if (!url) throw new HttpError(500, "internal", "Google sign-in isn't available right now.");
        const out = c.json({ url });
        relayCookies(out.headers, res);
        return out;
      })
      .get("/callback/google", requireGoogle, async (c) => {
        const res = await c.var.auth.handler(c.req.raw);
        const out = c.redirect(googleCallbackLocation(c, res), 302);
        relayCookies(out.headers, res);
        out.headers.set("Cache-Control", "no-store");
        // The callback URL carries Google's code: never in a Referer.
        out.headers.set("Referrer-Policy", "no-referrer");
        return out;
      })
      .get("/google", requireGoogle, async (c) => {
        const user = await verifiedUser(c);
        const row = await linkedGoogle(c, user.id);
        const status: GoogleStatus = {
          account: row ? { email: row.email, connectedAt: row.createdAt.getTime() } : null,
          fresh: (await sessionAge(c)) < SESSION_FRESH_AGE * 1000,
        };
        return c.json(status, 200, { "Cache-Control": "no-store" });
      })
      // Connect: like adding a passkey, a new way in needs a recent sign-in.
      .post("/google/link", requireGoogle, authRateLimit, async (c) => {
        assertSameOrigin(c);
        const user = await verifiedUser(c);
        c.header("Cache-Control", "no-store");
        if ((await sessionAge(c)) >= SESSION_FRESH_AGE * 1000) {
          throw new HttpError(403, "SESSION_NOT_FRESH", "Confirm it's you first.");
        }
        if (await linkedGoogle(c, user.id)) {
          throw new HttpError(409, "google_linked", "A Google account is already connected.");
        }
        const res = await apiResponse(() =>
          c.var.auth.api.linkSocialAccount({
            body: {
              provider: GOOGLE_PROVIDER_ID,
              callbackURL: ACCOUNT_PATH,
              errorCallbackURL: ACCOUNT_PATH,
              disableRedirect: true,
            },
            headers: c.req.raw.headers,
            asResponse: true,
          }),
        );
        if (!res.ok) return normalizeError(res);
        const { url } = (await res.json()) as { url?: string };
        if (!url) throw new HttpError(500, "internal", "Google sign-in isn't available right now.");
        const out = c.json({ url });
        relayCookies(out.headers, res);
        return out;
      })
      // No freshness check: it only takes a way in away, and email sign-in
      // always remains.
      .post("/google/unlink", requireGoogle, async (c) => {
        assertSameOrigin(c);
        const user = await verifiedUser(c);
        const removed = await drizzle(c.env.DB)
          .delete(accounts)
          .where(and(eq(accounts.userId, user.id), eq(accounts.providerId, GOOGLE_PROVIDER_ID)))
          .returning({ id: accounts.id });
        if (removed.length === 0) throw notFound("Google account");
        return c.json({ ok: true }, 200, { "Cache-Control": "no-store" });
      })
  );
}
