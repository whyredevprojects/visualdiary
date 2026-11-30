import { createMiddleware } from "hono/factory";
import type { AccountsAuth, AccountsBindings } from "./auth";
import { forbidden, tooManyRequests, unauthorized } from "./errors";

/** The signed-in user, as the rest of the API sees them. */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

/**
 * The slice of a product's Hono env that the account middleware needs.
 * Products extend it with their own bindings and variables.
 */
export interface AccountsEnv {
  Bindings: AccountsBindings;
  Variables: { auth: AccountsAuth; user: AuthUser };
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defence in depth for a product's own routes (better-auth checks its
 * own). Session cookies are SameSite=Lax already; on top of that,
 * state-changing requests must come from our own origin.
 */
export const sameOriginOnly = createMiddleware<AccountsEnv>(async (c, next) => {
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

/** 401 unless the request carries a valid session; sets `c.var.user`. */
export const requireUser = createMiddleware<AccountsEnv>(async (c, next) => {
  const session = await c.var.auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) throw unauthorized();
  const { id, email, name } = session.user;
  c.set("user", { id, email, name });
  await next();
});

/** Per-IP throttle for credential endpoints, via the Workers rate limiter. */
export const authRateLimit = createMiddleware<AccountsEnv>(async (c, next) => {
  const key = c.req.header("CF-Connecting-IP") ?? "unknown";
  const { success } = await c.env.AUTH_RATE_LIMITER.limit({ key });
  if (!success) throw tooManyRequests();
  await next();
});
