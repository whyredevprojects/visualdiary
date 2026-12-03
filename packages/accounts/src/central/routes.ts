/**
 * The login origin's HTTP API (apps/accounts), plan section 16.8: central
 * login's `/api/auth/*`, `/api/config` and `/api/continue`.
 */

import { APIError } from "better-auth/api";
import { type Context, Hono } from "hono";
import { type App, validateReturnTo } from "../apps";
import { normalizeName } from "../server/auth";
import { CONFIRM_PAGE_PATH, confirmLinkUrl } from "../server/confirm-link";
import { devMailboxEnabled, readDevMailbox } from "../server/email";
import { HttpError, notFound, unauthorized } from "../server/errors";
import { googleConfigured } from "../server/google";
import { type AccountsEnv, authRateLimit } from "../server/middleware";
import { passkeysEnabled } from "../server/passkeys";
import {
  appOrigin,
  assertSameOrigin,
  confirmLink,
  forward,
  publicAccountsConfig,
} from "../server/routes";
import { requireTurnstile } from "../server/turnstile";
import type { SessionUser } from "../service/api";
import { returnToOptions } from "./auth";
import { googleRoutes } from "./google";
import { passkeyRoutes } from "./passkeys";
import { consumeReturnTo } from "./return-to";

/**
 * better-auth answers errors as `{ code, message }`; the login origin's API
 * answers every error as `{ error: { code, message } }` (plan 16.8).
 */
export async function normalizeError(res: Response): Promise<Response> {
  if (res.ok || !res.headers.get("content-type")?.includes("application/json")) return res;
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as { code?: unknown; message?: unknown; error?: unknown } | null;
  if (!body || body.error !== undefined) return res;
  const code = typeof body.code === "string" && body.code ? body.code : "bad_request";
  const message =
    typeof body.message === "string" && body.message ? body.message : "Something went wrong";
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  return new Response(JSON.stringify({ error: { code, message } }), {
    status: res.status,
    headers,
  });
}

const forwardNormalized = async (c: Context<AccountsEnv>) => normalizeError(await forward(c));

/** Public configuration for the login page, for the app `returnTo` belongs to. */
export interface CentralLoginConfig {
  turnstileSiteKey: string | null;
  /** Sign in with Google (M6): on only with GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET set. */
  google: boolean;
  /** Passkey sign-in (M8): on whenever the login origin is configured. */
  passkeys: boolean;
  app: Pick<App, "id" | "name" | "accent" | "accentText">;
  /** The validated destination, or the home app's URL. */
  returnTo: string;
}

export function centralLoginConfig(
  env: AccountsEnv["Bindings"],
  returnTo: string | null | undefined,
): CentralLoginConfig {
  const destination = validateReturnTo(returnTo, returnToOptions(env));
  const { id, name, accent, accentText } = destination.app;
  return {
    ...publicAccountsConfig(env),
    google: googleConfigured(env),
    passkeys: passkeysEnabled(env),
    app: { id, name, accent, accentText },
    returnTo: destination.url,
  };
}

/** The signed-in, verified user, or a 401. */
export async function verifiedUser<E extends AccountsEnv>(c: Context<E>): Promise<SessionUser> {
  const session = await c.var.auth.api.getSession({ headers: c.req.raw.headers });
  if (!session?.user.emailVerified) throw unauthorized();
  const { id, email, name } = session.user;
  return { id, email, name };
}

/**
 * The login origin's `/api/auth/*` (apps/accounts): central login. The HTTP
 * API is plan section 16.8; the login SPA is its only client. Expects
 * `c.var.auth` built with `createCentralAuth` (./auth.ts).
 */
export function centralAccountsRoutes() {
  return (
    new Hono<AccountsEnv>()
      .post("/sign-in/*", authRateLimit)
      .post("/sign-in/magic-link", requireTurnstile, forwardNormalized)
      // The page navigates to /api/continue next; the body carries only the
      // address (better-auth's has the session token, which scripts don't need).
      .post("/sign-in/email-otp", async (c) => {
        const res = await forward(c);
        if (!res.ok) return normalizeError(res);
        const body = (await res.json()) as { user: { email: string } };
        const out = c.json({ email: body.user.email }, 200, { "Cache-Control": "no-store" });
        for (const cookie of res.headers.getSetCookie()) out.headers.append("Set-Cookie", cookie);
        return out;
      })
      .get("/magic-link/verify", (c) => {
        const token = c.req.query("token");
        const location = token
          ? confirmLinkUrl(appOrigin(c), token)
          : `${appOrigin(c)}${CONFIRM_PAGE_PATH}`;
        c.header("Cache-Control", "no-store");
        c.header("Referrer-Policy", "no-referrer");
        return c.redirect(location, 302);
      })
      .post("/confirm-link", authRateLimit, (c) =>
        confirmLink(c, (token, adapter) => consumeReturnTo(adapter, token, returnToOptions(c.env))),
      )
      .get("/session", async (c) => {
        const { headers, response } = await c.var.auth.api.getSession({
          headers: c.req.raw.headers,
          returnHeaders: true,
        });
        const user = response?.user.emailVerified
          ? { id: response.user.id, email: response.user.email, name: response.user.name }
          : null;
        const out = c.json({ user }, 200, { "Cache-Control": "no-store" });
        if (user)
          for (const cookie of headers.getSetCookie()) out.headers.append("Set-Cookie", cookie);
        return out;
      })
      .post("/sign-out", async (c) => {
        assertSameOrigin(c);
        const { headers } = await c.var.auth.api.signOut({
          headers: c.req.raw.headers,
          returnHeaders: true,
        });
        const out = c.json({ ok: true }, 200, { "Cache-Control": "no-store" });
        for (const cookie of headers.getSetCookie()) out.headers.append("Set-Cookie", cookie);
        return out;
      })
      // The account page's rename. Same answer shape as an app's own
      // /api/auth/update-user (@workspace/accounts/app).
      .post("/update-user", async (c) => {
        assertSameOrigin(c);
        const user = await verifiedUser(c);
        const body = (await c.req.json().catch(() => null)) as { name?: unknown } | null;
        let name: string;
        try {
          name = normalizeName(body?.name);
        } catch (error) {
          if (error instanceof APIError) throw new HttpError(400, "invalid_name", error.message);
          throw error;
        }
        await c.var.auth.api.updateUser({ headers: c.req.raw.headers, body: { name } });
        return c.json({ user: { ...user, name } }, 200, { "Cache-Control": "no-store" });
      })
      // "Sign out everywhere": ends every session of this account, on every
      // device. The page then calls /sign-out to expire this browser's cookie.
      .post("/revoke-sessions", async (c) => {
        assertSameOrigin(c);
        await verifiedUser(c);
        await c.var.auth.api.revokeSessions({ headers: c.req.raw.headers });
        return c.json({ ok: true }, 200, { "Cache-Control": "no-store" });
      })
      // Sign in with Google and the account page's Google row (./google.ts).
      // Every route there is 404 unless Google is configured.
      .route("/", googleRoutes())
      // Passkey ceremonies and the account page's list (./passkeys.ts).
      .route("/passkey", passkeyRoutes())
      .get("/dev-mailbox", (c) => {
        if (!devMailboxEnabled(c.env)) throw notFound("Endpoint");
        const email = readDevMailbox(c.req.query("to") ?? "");
        if (!email) throw notFound("Email");
        return c.json(email);
      })
  );
}

/**
 * `GET /api/continue?return_to=…`: the only way off the login origin.
 * Signed in: 302 to the validated destination. Not: 302 to the login page,
 * keeping the destination.
 */
export async function continueToApp(c: Context<AccountsEnv>): Promise<Response> {
  const returnTo = c.req.query("return_to");
  const destination = validateReturnTo(returnTo, returnToOptions(c.env));
  const session = await c.var.auth.api.getSession({ headers: c.req.raw.headers });
  c.header("Cache-Control", "no-store");
  if (!session?.user.emailVerified) {
    const login = new URL("/login", appOrigin(c));
    login.searchParams.set("return_to", destination.url);
    return c.redirect(login.toString(), 302);
  }
  return c.redirect(destination.url, 302);
}
