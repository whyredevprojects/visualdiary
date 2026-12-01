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

/**
 * 401 unless the request carries a valid session; sets `c.var.user`.
 *
 * The session's user must have a verified email. Every sign-in now proves
 * the address (link or code), so an unverified user's session can only be
 * a leftover from password sign-in, e.g. one created by a not-yet-updated
 * Worker after migration 0002_passwordless ran. Those count as no session.
 */
export const requireUser = createMiddleware<AccountsEnv>(async (c, next) => {
  const session = await c.var.auth.api.getSession({ headers: c.req.raw.headers });
  if (!session?.user.emailVerified) throw unauthorized();
  const { id, email, name } = session.user;
  c.set("user", { id, email, name });
  await next();
});

/** Hextets of an IPv6 address, or null if it isn't one. */
function ipv6Hextets(address: string): string[] | null {
  if (!address.includes(":")) return null;
  const [head = "", tail, ...extra] = address.split("::");
  if (extra.length > 0) return null;
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  // An embedded IPv4 tail (e.g. ::ffff:1.2.3.4) counts as two hextets.
  const ipv4InTail = (right.at(-1) ?? left.at(-1) ?? "").includes(".") ? 1 : 0;
  const missing = 8 - left.length - right.length - ipv4InTail;
  if (tail === undefined ? missing !== 0 : missing < 1) return null;
  return [...left, ...Array<string>(tail === undefined ? 0 : missing).fill("0"), ...right];
}

/**
 * The rate-limit key for a client IP. IPv6 clients usually get a whole /64
 * (2^64 addresses), so they are keyed by that prefix; IPv4 by the address.
 */
export function rateLimitKey(ip: string | undefined): string {
  if (!ip) return "unknown";
  const hextets = ipv6Hextets(ip.trim().toLowerCase());
  if (!hextets) return ip;
  // IPv4-mapped (::ffff:a.b.c.d): that's really an IPv4 client.
  const last = hextets.at(-1) ?? "";
  if (last.includes(".") && hextets.slice(0, 5).every((h) => Number.parseInt(h, 16) === 0)) {
    return last;
  }
  const prefix = hextets.slice(0, 4).map((h) => (Number.parseInt(h, 16) || 0).toString(16));
  return `${prefix.join(":")}::/64`;
}

/** Per-client throttle for sign-in endpoints, via the Workers rate limiter. */
export const authRateLimit = createMiddleware<AccountsEnv>(async (c, next) => {
  const key = rateLimitKey(c.req.header("CF-Connecting-IP"));
  const { success } = await c.env.AUTH_RATE_LIMITER.limit({ key });
  if (!success) throw tooManyRequests();
  await next();
});
