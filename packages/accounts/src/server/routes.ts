import { Hono } from "hono";
import { type AccountsEnv, authRateLimit } from "./middleware";
import { requireTurnstile } from "./turnstile";

/** Public runtime configuration the browser needs for the sign-in forms. */
export interface AccountsPublicConfig {
  turnstileSiteKey: string | null;
}

export function publicAccountsConfig(env: AccountsEnv["Bindings"]): AccountsPublicConfig {
  return { turnstileSiteKey: env.TURNSTILE_SECRET_KEY ? (env.TURNSTILE_SITE_KEY ?? null) : null };
}

/**
 * Mounts better-auth under /auth/* (relative to the caller's base path),
 * with every credential or email-sending route throttled per IP, and the
 * Turnstile check on anything that creates an account or sends an email.
 * Sign-out and profile edits aren't throttled, so a shared office IP can't
 * lock people out of those.
 *
 * Expects `c.var.auth` to be set by an earlier middleware.
 */
export function accountsRoutes() {
  return new Hono<AccountsEnv>()
    .post("/sign-in/*", authRateLimit)
    .post("/sign-up/*", authRateLimit)
    .post("/request-password-reset", authRateLimit)
    .post("/reset-password", authRateLimit)
    .post("/change-password", authRateLimit)
    .post("/verify-password", authRateLimit)
    .post("/change-email", authRateLimit)
    .post("/delete-user", authRateLimit)
    .post("/sign-up/*", requireTurnstile)
    .post("/sign-in/magic-link", requireTurnstile)
    .post("/request-password-reset", requireTurnstile)
    .on(["GET", "POST"], "/*", (c) => c.var.auth.handler(c.req.raw));
}
