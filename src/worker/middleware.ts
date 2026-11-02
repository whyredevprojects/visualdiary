import { createMiddleware } from "hono/factory";
import { getAuth } from "./auth";
import { createDatabase } from "./db/client";
import type { AppEnv } from "./env";
import { forbidden, tooManyRequests, unauthorized } from "./lib/errors";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const withServices = createMiddleware<AppEnv>(async (c, next) => {
  c.set("db", createDatabase(c.env.DB));
  c.set("auth", getAuth(c.env));
  await next();
});

/**
 * CSRF defence in depth for our own routes (better-auth checks its own).
 * Session cookies are SameSite=Lax already; on top of that, state-changing
 * requests must come from our own origin.
 */
export const sameOriginOnly = createMiddleware<AppEnv>(async (c, next) => {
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

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const session = await c.var.auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) throw unauthorized();
  const { id, email, name } = session.user;
  c.set("user", { id, email, name });
  await next();
});

/** Per-IP throttle for credential endpoints, via the Workers rate limiter. */
export const authRateLimit = createMiddleware<AppEnv>(async (c, next) => {
  const key = c.req.header("CF-Connecting-IP") ?? "unknown";
  const { success } = await c.env.AUTH_RATE_LIMITER.limit({ key });
  if (!success) throw tooManyRequests();
  await next();
});
