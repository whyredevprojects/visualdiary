/**
 * Cloudflare Turnstile (bot check) for endpoints that send email or create
 * accounts, so they can't be scripted to bomb inboxes or burn the email
 * provider's sender reputation.
 *
 * Enabled when TURNSTILE_SECRET_KEY is set. The browser passes the widget's
 * token in the `X-Turnstile-Token` header; we verify it with Cloudflare.
 * https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
 */

import { createMiddleware } from "hono/factory";
import { HttpError } from "./errors";
import type { AccountsEnv } from "./middleware";

export const TURNSTILE_HEADER = "X-Turnstile-Token";
const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const VERIFY_TIMEOUT_MS = 5000;

interface SiteverifyResponse {
  success: boolean;
  hostname?: string;
  "error-codes"?: string[];
}

const failed = () =>
  new HttpError(403, "captcha_failed", "Please complete the “I'm human” check and try again");

export async function verifyTurnstile(
  secret: string,
  token: string,
  remoteIp: string | undefined,
  expectedHostname: string,
): Promise<boolean> {
  const body = new FormData();
  body.set("secret", secret);
  body.set("response", token);
  if (remoteIp) body.set("remoteip", remoteIp);
  const res = await fetch(SITEVERIFY_URL, {
    method: "POST",
    body,
    signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`siteverify returned ${res.status}`);
  const result = (await res.json()) as SiteverifyResponse;
  // Tokens are bound to the site they were issued on; reject ones minted
  // elsewhere with the same site key. Cloudflare's test keys report
  // "example.com", which we accept so the test keys keep working.
  return (
    result.success && (result.hostname === expectedHostname || result.hostname === "example.com")
  );
}

export const requireTurnstile = createMiddleware<AccountsEnv>(async (c, next) => {
  const secret = c.env.TURNSTILE_SECRET_KEY;
  if (secret && c.req.method === "POST") {
    const token = c.req.header(TURNSTILE_HEADER);
    if (!token || token.length > 2048) throw failed();
    let ok: boolean;
    try {
      ok = await verifyTurnstile(
        secret,
        token,
        c.req.header("CF-Connecting-IP"),
        new URL(c.req.url).hostname,
      );
    } catch (error) {
      // Cloudflare unreachable or slow: fail closed, but say so honestly.
      console.error("Turnstile verification unavailable", error);
      throw new HttpError(
        503,
        "captcha_unavailable",
        "The bot check is unavailable right now. Please try again shortly.",
      );
    }
    if (!ok) throw failed();
  }
  await next();
});
