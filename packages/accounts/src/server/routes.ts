import { type Context, Hono } from "hono";
import {
  allowedDomains,
  DOMAIN_RESTRICTED_CODE,
  DOMAIN_RESTRICTED_MESSAGE,
  type InternalAdapter,
  isEmailAllowed,
  signInGuessesIdentifier,
} from "./auth";
import { CONFIRM_PAGE_PATH, confirmLinkUrl } from "./confirm-link";
import { devMailboxEnabled, readDevMailbox } from "./email";
import { badRequest, forbidden, HttpError, notFound } from "./errors";
import { type AccountsEnv, authRateLimit } from "./middleware";
import { requireTurnstile } from "./turnstile";

/** Public runtime configuration the browser needs for the sign-in forms. */
export interface AccountsPublicConfig {
  turnstileSiteKey: string | null;
}

export function publicAccountsConfig(env: AccountsEnv["Bindings"]): AccountsPublicConfig {
  return { turnstileSiteKey: env.TURNSTILE_SECRET_KEY ? (env.TURNSTILE_SITE_KEY ?? null) : null };
}

export const LINK_USED_MESSAGE = "This link has already been used or has expired.";

/** Hands the request to better-auth as is. */
export const forward = (c: Context<AccountsEnv>) => c.var.auth.handler(c.req.raw);

/** The app's own origin: BETTER_AUTH_URL when set, else the request's. */
export function appOrigin<E extends AccountsEnv>(c: Context<E>): string {
  return new URL(c.env.BETTER_AUTH_URL || c.req.url).origin;
}

/**
 * Mounts better-auth under /auth/* (relative to the caller's base path).
 *
 * Only the endpoints the products use are forwarded; every other path
 * (better-auth's password, sign-up and plugin extras) falls through to the
 * caller's 404. Sign-in requests are throttled per IP, and the one that
 * sends an email also needs the Turnstile check. Checking a code doesn't:
 * the code itself proves the person got the email, and the rate limit plus
 * the per-code attempt cap stop guessing. Sign-out and profile edits aren't
 * throttled, so a shared office IP can't lock people out of those.
 *
 * Expects `c.var.auth` to be set by an earlier middleware.
 */
export function accountsRoutes() {
  return (
    new Hono<AccountsEnv>()
      .post("/sign-in/*", authRateLimit)
      .post("/sign-in/magic-link", requireTurnstile, forward)
      .post("/sign-in/email-otp", forward)
      // better-auth's GET verify would consume the token on a plain GET, which
      // link scanners do. It is never forwarded: links from emails sent before
      // the confirm page existed are sent on to it instead, token intact.
      .get("/magic-link/verify", (c) => {
        const token = c.req.query("token");
        const location = token
          ? confirmLinkUrl(appOrigin(c), token)
          : `${appOrigin(c)}${CONFIRM_PAGE_PATH}`;
        c.header("Cache-Control", "no-store");
        c.header("Referrer-Policy", "no-referrer");
        return c.redirect(location, 302);
      })
      // The confirm page's "Sign in" button: consumes the link's token and
      // starts a session. Same-origin only.
      .post("/confirm-link", authRateLimit, (c) => confirmLink(c))
      .get("/get-session", forward)
      .post("/sign-out", forward)
      .post("/update-user", forward)
      .get("/list-sessions", forward)
      .post("/revoke-session", forward)
      .post("/revoke-sessions", forward)
      .post("/revoke-other-sessions", forward)
      // Local development and end-to-end tests: read the last email sent to
      // an address instead of a real inbox. 404 unless DEV_MAILBOX=1 on a
      // plain-http origin without an email provider.
      .get("/dev-mailbox", (c) => {
        if (!devMailboxEnabled(c.env)) throw notFound("Endpoint");
        const email = readDevMailbox(c.req.query("to") ?? "");
        if (!email) throw notFound("Email");
        return c.json(email);
      })
  );
}

/** Same-origin only: the login pages' own POSTs. */
export function assertSameOrigin<E extends AccountsEnv>(c: Context<E>): void {
  if (c.req.header("Origin") !== appOrigin(c)) throw forbidden("Cross-origin request blocked");
  const fetchSite = c.req.header("Sec-Fetch-Site");
  if (fetchSite && fetchSite !== "same-origin") throw forbidden("Cross-site request blocked");
}

/**
 * Central login's part in confirming a link (src/central): where the link
 * leads, read (and used up) from its return row.
 */
export type LinkRedirect = (token: string, adapter: InternalAdapter) => Promise<string>;

/**
 * The confirm page's "Sign in": consumes the link's token and starts a
 * session. Answers `{ status, email }` (per-product) or, given `redirectFor`
 * (central login), `{ email, redirect }`.
 */
export async function confirmLink(
  c: Context<AccountsEnv>,
  redirectFor?: LinkRedirect,
): Promise<Response> {
  assertSameOrigin(c);
  const body = (await c.req.json().catch(() => null)) as { token?: unknown } | null;
  const token = body?.token;
  if (typeof token !== "string" || token.length === 0 || token.length > 256) {
    throw badRequest("Missing sign-in link token");
  }
  // No callbackURL: better-auth then answers 200 with a session cookie,
  // or redirects with ?error=… when the token is unknown, expired or
  // already used.
  const auth = c.var.auth;
  const res = await auth.api.magicLinkVerify({
    query: { token },
    headers: c.req.raw.headers,
    asResponse: true,
  });
  c.header("Cache-Control", "no-store");
  if (res.status !== 200) {
    const location = res.headers.get("Location");
    const params = location ? new URL(location, appOrigin(c)).searchParams : null;
    // A new account outside ALLOWED_EMAIL_DOMAINS is refused by the
    // create hook, which better-auth reports as a redirect too.
    if (params?.get("error") === DOMAIN_RESTRICTED_CODE) {
      throw new HttpError(400, DOMAIN_RESTRICTED_CODE, DOMAIN_RESTRICTED_MESSAGE);
    }
    throw new HttpError(400, params?.get("error") ?? "INVALID_TOKEN", LINK_USED_MESSAGE);
  }
  const verified = (await res.json()) as { token: string; user: { email: string } };
  const { internalAdapter } = await auth.$context;
  // Per-product mode: link tokens live in the shared identity database, so
  // a link issued by another product (with an open sign-up) works here too.
  // For an existing account outside this product's allowed domains, undo
  // the sign-in: drop the new session and withhold its cookie. (Central
  // login has one ALLOWED_EMAIL_DOMAINS, checked before any link is sent.)
  if (!redirectFor && !isEmailAllowed(verified.user.email, allowedDomains(c.env))) {
    await internalAdapter.deleteSession(verified.token);
    throw new HttpError(400, DOMAIN_RESTRICTED_CODE, DOMAIN_RESTRICTED_MESSAGE);
  }
  // The address is proven: any count of wrong codes for it can go.
  await internalAdapter.deleteVerificationByIdentifier(
    signInGuessesIdentifier(verified.user.email),
  );
  // Only the cookie goes back: the JSON body holds the session token,
  // which page scripts have no business seeing. The email lets the
  // page warn when the link signed in a different account than the
  // one this browser asked for (login CSRF).
  const out = redirectFor
    ? c.json({ email: verified.user.email, redirect: await redirectFor(token, internalAdapter) })
    : c.json({ status: true, email: verified.user.email });
  for (const cookie of res.headers.getSetCookie()) out.headers.append("Set-Cookie", cookie);
  return out;
}
