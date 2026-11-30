import { type Context, Hono } from "hono";
import { devMailboxEnabled, readDevMailbox } from "./email";
import { notFound } from "./errors";
import { type AccountsEnv, authRateLimit } from "./middleware";
import { requireTurnstile } from "./turnstile";

/** Public runtime configuration the browser needs for the sign-in forms. */
export interface AccountsPublicConfig {
  turnstileSiteKey: string | null;
}

export function publicAccountsConfig(env: AccountsEnv["Bindings"]): AccountsPublicConfig {
  return { turnstileSiteKey: env.TURNSTILE_SECRET_KEY ? (env.TURNSTILE_SITE_KEY ?? null) : null };
}

const forward = (c: Context<AccountsEnv>) => c.var.auth.handler(c.req.raw);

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
      .get("/magic-link/verify", forward)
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
