import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { safeNext } from "../client/safe-next";
import { forbidden, HttpError, unauthorized } from "../server/errors";
import type { AccountsApi, SessionResult, SessionUser } from "../service/api";

/** The signed-in user, as an app's API sees them (`c.var.user`). */
export type AuthUser = SessionUser;

/** What an app's Worker needs to use the central accounts service. */
export interface AccountsAppBindings {
  /** Service binding to the accounts Worker's `AccountsService` entrypoint (or the fake). */
  ACCOUNTS: AccountsApi;
  /** This app's own public origin, e.g. https://tidemark.deskdrawer.work (no trailing slash). */
  APP_ORIGIN: string;
  /** The login origin, e.g. https://accounts.deskdrawer.work (no trailing slash). */
  ACCOUNTS_URL: string;
}

/** The slice of an app's Hono env the account middleware needs; apps extend it. */
export interface AccountsAppEnv {
  Bindings: AccountsAppBindings;
  Variables: { user: AuthUser };
}

/** The accounts service couldn't be reached (bad deploy, not running locally). */
export const accountsUnavailable = () =>
  new HttpError(503, "accounts_unavailable", "Sign-in is unavailable right now. Try again soon.");

/**
 * The session a request carries, asked of the accounts service with the
 * request's whole Cookie header. Null when there is none. A failing service
 * becomes a 503 HttpError (logged), never "signed out".
 *
 * Framework-neutral, for code outside Hono (Planning Poker's WebSocket gate).
 */
export async function sessionFor(
  accounts: AccountsApi,
  request: Request | Headers,
): Promise<SessionResult | null> {
  const headers = request instanceof Headers ? request : request.headers;
  try {
    return await accounts.getSession(headers.get("Cookie"));
  } catch (error) {
    console.error("Accounts service getSession failed", {
      name: error instanceof Error ? error.name : typeof error,
      message: error instanceof Error ? error.message : "non-Error thrown",
    });
    throw accountsUnavailable();
  }
}

/** Appends Set-Cookie values to a Response, copying it first if its headers are immutable. */
export function withSetCookies(response: Response, setCookie: readonly string[]): Response {
  if (setCookie.length === 0) return response;
  try {
    for (const value of setCookie) response.headers.append("Set-Cookie", value);
    return response;
  } catch {
    const copy = new Response(response.body, response);
    for (const value of setCookie) copy.headers.append("Set-Cookie", value);
    return copy;
  }
}

/**
 * Relays Set-Cookie values onto `c.res` after the handler ran (also for
 * error responses produced by the app's onError).
 */
export function relaySetCookies(c: Context, setCookie: readonly string[]): void {
  if (setCookie.length === 0) return;
  const response = withSetCookies(c.res, setCookie);
  if (response !== c.res) {
    // Hono's `res` setter copies the previous response's Set-Cookie headers
    // over the new one's, which would drop ours; clear it first.
    c.res = undefined;
    c.res = response;
  }
}

/**
 * 401 unless the request carries a live session; sets `c.var.user` and
 * relays a renewed session cookie on the response.
 */
export const requireUser = createMiddleware<AccountsAppEnv>(async (c, next) => {
  const session = await sessionFor(c.env.ACCOUNTS, c.req.raw);
  if (!session) throw unauthorized();
  c.set("user", session.user);
  await next();
  relaySetCookies(c, session.setCookie);
});

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defence for an app's own routes. The apps share a registrable
 * domain, so SameSite=Lax cookies ride along on requests from sibling apps
 * too: state-changing requests must come from this very origin.
 */
export const sameOriginOnly = createMiddleware(async (c, next) => {
  if (!SAFE_METHODS.has(c.req.method)) {
    const fetchSite = c.req.header("Sec-Fetch-Site");
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
      throw forbidden("Cross-site request blocked");
    }
    const origin = c.req.header("Origin");
    if (origin && origin !== new URL(c.req.url).origin) {
      throw forbidden("Cross-origin request blocked");
    }
  }
  await next();
});

export interface LoginOptions {
  /** Open the login page on its sign-up variant (asks for a name). */
  mode?: "signup";
}

/**
 * The central login page for this app, returning to `next` (a path on this
 * app; anything else becomes "/"). The app's origin comes from APP_ORIGIN,
 * never from the request.
 */
export function loginUrl(
  env: Pick<AccountsAppBindings, "APP_ORIGIN" | "ACCOUNTS_URL">,
  next?: string | null,
  options: LoginOptions = {},
): string {
  const origin = env.APP_ORIGIN.replace(/\/+$/, "");
  const returnTo = `${origin}${safeNext(next ?? null, origin)}`;
  const url = new URL("/login", env.ACCOUNTS_URL);
  url.searchParams.set("return_to", returnTo);
  if (options.mode === "signup") url.searchParams.set("mode", "signup");
  return url.toString();
}
