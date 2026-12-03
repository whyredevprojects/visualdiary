/**
 * The login origin's passkey routes, mounted at `/api/auth/passkey`
 * (docs/accounts/passkeys-research.md, section 4). better-auth's own passkey
 * endpoints are never reachable over HTTP (DISABLED_AUTH_PATHS); these call
 * them through `auth.api` with our checks around them:
 *
 * - Sign-in answers `{ email }` plus the session cookie, never the session
 *   token in a body, and goes on through /api/continue like a code sign-in.
 * - ALLOWED_EMAIL_DOMAINS is checked again at every passkey sign-in (in the
 *   plugin's afterVerification, before the session exists).
 * - The unauthenticated options request writes a challenge row, so it is
 *   rate-limited per IP like the sign-in POSTs. No Turnstile: a ceremony
 *   sends nothing and needs a private key to succeed.
 * - Passkeys are never looked up by email: sign-in options carry no
 *   `allowCredentials` for a signed-out caller (discoverable credentials).
 * - Adding one needs a session at most SESSION_FRESH_AGE old (403
 *   SESSION_NOT_FRESH otherwise) and emails the account.
 */

import { APIError } from "better-auth/api";
import { and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { type Context, Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { HOME_APP, SUITE_NAME } from "../apps";
import { sendInBackground } from "../server/auth";
import { passkeyAddedEmail } from "../server/email-templates";
import { badRequest, HttpError, notFound, tooManyRequests } from "../server/errors";
import { type AccountsEnv, authRateLimit, rateLimitKey } from "../server/middleware";
import {
  normalizePasskeyName,
  PASSKEY_FAILED_CODE,
  PASSKEY_NAME_MAX,
  passkeyConfig,
  passkeyLabel,
  passkeysEnabled,
  SESSION_FRESH_AGE,
} from "../server/passkeys";
import { appOrigin, assertSameOrigin } from "../server/routes";
import { passkeys } from "../server/schema";
import { brandingFor } from "./auth";
import { normalizeError, verifiedUser } from "./routes";

/** The accounts Worker's env: central login plus the identity database. */
export interface CentralEnv {
  Bindings: AccountsEnv["Bindings"] & { DB: D1Database };
  Variables: AccountsEnv["Variables"];
}

/** A passkey as the account page sees it (no public key, no counter). */
export interface PasskeyView {
  id: string;
  /** The stored name, else the authenticator's, else "Passkey". */
  name: string;
  /** Milliseconds since the epoch. */
  createdAt: number;
  lastUsedAt: number | null;
  /** Backed up (synced through a password manager), else bound to one device. */
  synced: boolean;
  /** base64url, for the WebAuthn Signal API. */
  credentialId: string;
  /** base64url WebAuthn user handle, when known, for the Signal API. */
  userHandle: string | null;
}

export interface PasskeyList {
  passkeys: PasskeyView[];
  /** False when adding one first needs an email code (session older than a day). */
  fresh: boolean;
  /** The RP ID, for the WebAuthn Signal API (null with passkeys off). */
  rpId: string | null;
}

type PasskeyRow = typeof passkeys.$inferSelect;

function view(row: PasskeyRow): PasskeyView {
  return {
    id: row.id,
    name: passkeyLabel(row),
    createdAt: row.createdAt.getTime(),
    lastUsedAt: row.lastUsedAt?.getTime() ?? null,
    synced: row.backedUp,
    credentialId: row.credentialID,
    userHandle: row.userHandle,
  };
}

/** Where a registration's WebAuthn user handle waits for its verification. */
const handleIdentifier = (challenge: string) => `passkey-user-handle:${challenge}`;
/** The plugin's challenge lifetime. */
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

/** auth.api with `asResponse`, with a thrown APIError turned into its response. */
export async function apiResponse(call: () => Promise<Response>): Promise<Response> {
  try {
    return await call();
  } catch (error) {
    if (!(error instanceof APIError)) throw error;
    const body = error.body as { code?: string; message?: string } | undefined;
    return Response.json(
      { code: body?.code ?? "bad_request", message: body?.message ?? error.message },
      { status: error.statusCode, headers: error.headers },
    );
  }
}

async function errorCode(res: Response): Promise<string | null> {
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as { code?: unknown } | null;
  return typeof body?.code === "string" ? body.code : null;
}

/** A Response's Set-Cookie headers onto Hono's response. */
function relayCookies(c: Context<CentralEnv>, res: Response): void {
  for (const cookie of res.headers.getSetCookie()) c.header("Set-Cookie", cookie, { append: true });
}

/** The challenge a WebAuthn response answers, from its clientDataJSON (base64url). */
export function challengeOf(response: unknown): string | null {
  const data = (response as { response?: { clientDataJSON?: unknown } } | null)?.response
    ?.clientDataJSON;
  if (typeof data !== "string") return null;
  try {
    const json = atob(data.replace(/-/g, "+").replace(/_/g, "/"));
    const parsed = JSON.parse(json) as { challenge?: unknown };
    return typeof parsed.challenge === "string" ? parsed.challenge : null;
  } catch {
    return null;
  }
}

async function credentialBody(c: Context<CentralEnv>): Promise<Record<string, unknown>> {
  const body = (await c.req.json().catch(() => null)) as { response?: unknown } | null;
  const response = body?.response;
  if (!response || typeof response !== "object" || Array.isArray(response)) {
    throw badRequest("Missing passkey response");
  }
  return response as Record<string, unknown>;
}

const SIGN_IN_FAILED = "Couldn't sign you in with that passkey. Try again, or use your email.";

/** What a failed passkey sign-in answers: one 400 with a code the page can act on. */
function signInFailure(code: string | null): HttpError {
  switch (code) {
    case "PASSKEY_NOT_FOUND":
      return new HttpError(
        400,
        "PASSKEY_NOT_FOUND",
        "That passkey isn't linked to an account any more. Sign in with your email instead.",
      );
    case "CHALLENGE_NOT_FOUND":
      return new HttpError(400, "CHALLENGE_NOT_FOUND", "That took too long. Try again.");
    case "domain_restricted":
      return new HttpError(400, "domain_restricted", "This address can't sign in here.");
    default:
      return new HttpError(400, PASSKEY_FAILED_CODE, SIGN_IN_FAILED);
  }
}

/** Per-IP throttle for the options and registration requests (PASSKEY_RATE_LIMITER). */
const passkeyRateLimit = createMiddleware<CentralEnv>(async (c, next) => {
  const limiter = c.env.PASSKEY_RATE_LIMITER ?? c.env.AUTH_RATE_LIMITER;
  const { success } = await limiter.limit({ key: rateLimitKey(c.req.header("CF-Connecting-IP")) });
  if (!success) throw tooManyRequests();
  await next();
});

export function passkeyRoutes() {
  return (
    new Hono<CentralEnv>()
      // Options for navigator.credentials.get. Signed out (the login page),
      // allowCredentials is empty: the browser offers whatever passkeys it
      // has for the RP ID, and nobody learns whether an address has one.
      .get("/generate-authenticate-options", passkeyRateLimit, async (c) => {
        const res = await apiResponse(() =>
          c.var.auth.api.generatePasskeyAuthenticationOptions({
            headers: c.req.raw.headers,
            asResponse: true,
          }),
        );
        c.header("Cache-Control", "no-store");
        if (!res.ok) return normalizeError(res);
        relayCookies(c, res);
        return c.json(await res.json());
      })
      .post("/sign-in", authRateLimit, async (c) => {
        assertSameOrigin(c);
        const response = await credentialBody(c);
        const res = await apiResponse(() =>
          c.var.auth.api.verifyPasskeyAuthentication({
            // The plugin validates the shape; SimpleWebAuthn checks the rest.
            body: { response: response as never },
            headers: c.req.raw.headers,
            asResponse: true,
          }),
        );
        c.header("Cache-Control", "no-store");
        if (res.status >= 500) return normalizeError(res);
        if (!res.ok) throw signInFailure(await errorCode(res));
        // The body holds the session (token included); only the cookie and
        // the address go back. The page then goes through /api/continue.
        const { user } = (await res.json()) as { user: { email: string } };
        relayCookies(c, res);
        return c.json({ email: user.email });
      })
      // Options for navigator.credentials.create: the signed-in user's own
      // passkeys are excluded. 403 SESSION_NOT_FRESH for an old session.
      .get("/generate-register-options", passkeyRateLimit, async (c) => {
        await verifiedUser(c);
        const res = await apiResponse(() =>
          c.var.auth.api.generatePasskeyRegistrationOptions({
            headers: c.req.raw.headers,
            query: {},
            asResponse: true,
          }),
        );
        c.header("Cache-Control", "no-store");
        if (!res.ok) return normalizeError(res);
        const options = (await res.json()) as { challenge: string; user: { id: string } };
        // Keep the user handle the plugin made up, for the Signal API.
        const { internalAdapter } = await c.var.auth.$context;
        await internalAdapter.createVerificationValue({
          identifier: handleIdentifier(options.challenge),
          value: options.user.id,
          expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS),
        });
        relayCookies(c, res);
        return c.json(options);
      })
      .post("/verify-registration", passkeyRateLimit, async (c) => {
        assertSameOrigin(c);
        const user = await verifiedUser(c);
        const response = await credentialBody(c);
        // No name (afterVerification picks one) and never createSession.
        const res = await apiResponse(() =>
          c.var.auth.api.verifyPasskeyRegistration({
            body: { response },
            headers: c.req.raw.headers,
            asResponse: true,
          }),
        );
        c.header("Cache-Control", "no-store");
        if (!res.ok) return normalizeError(res);
        const created = (await res.json()) as { id: string };
        const db = drizzle(c.env.DB);
        // Verified, so the challenge in clientDataJSON is the one we issued.
        const challenge = challengeOf(response);
        if (challenge) {
          const { internalAdapter } = await c.var.auth.$context;
          const row = await internalAdapter.findVerificationValue(handleIdentifier(challenge));
          if (row) {
            await internalAdapter.deleteVerificationByIdentifier(handleIdentifier(challenge));
            if (row.expiresAt >= new Date()) {
              await db
                .update(passkeys)
                .set({ userHandle: row.value })
                .where(and(eq(passkeys.id, created.id), eq(passkeys.userId, user.id)));
            }
          }
        }
        const [row] = await db.select().from(passkeys).where(eq(passkeys.id, created.id));
        if (!row) throw new HttpError(500, "internal", "Couldn't save the passkey");
        const passkey = view(row);
        sendInBackground(c.env, {
          ...passkeyAddedEmail(brandingFor(HOME_APP), user.email, {
            passkeyName: passkey.name,
            accountUrl: `${appOrigin(c)}/account`,
          }),
          fromName: SUITE_NAME,
        });
        return c.json({ passkey });
      })
      .get("/list", async (c) => {
        const user = await verifiedUser(c);
        const session = await c.var.auth.api.getSession({ headers: c.req.raw.headers });
        const age = Date.now() - new Date(session?.session.createdAt ?? 0).getTime();
        const rows = await drizzle(c.env.DB)
          .select()
          .from(passkeys)
          .where(eq(passkeys.userId, user.id))
          .orderBy(asc(passkeys.createdAt));
        const list: PasskeyList = {
          passkeys: rows.map(view),
          fresh: age < SESSION_FRESH_AGE * 1000,
          rpId: passkeysEnabled(c.env) ? passkeyConfig(c.env).rpID : null,
        };
        return c.json(list, 200, { "Cache-Control": "no-store" });
      })
      .post("/rename", async (c) => {
        assertSameOrigin(c);
        const user = await verifiedUser(c);
        const body = (await c.req.json().catch(() => null)) as {
          id?: unknown;
          name?: unknown;
        } | null;
        const name = normalizePasskeyName(body?.name);
        if (!name) {
          throw new HttpError(400, "invalid_name", `Name must be 1–${PASSKEY_NAME_MAX} characters`);
        }
        if (typeof body?.id !== "string") throw notFound("Passkey");
        const [row] = await drizzle(c.env.DB)
          .update(passkeys)
          .set({ name })
          .where(and(eq(passkeys.id, body.id), eq(passkeys.userId, user.id)))
          .returning();
        if (!row) throw notFound("Passkey");
        return c.json({ passkey: view(row) }, 200, { "Cache-Control": "no-store" });
      })
      // No freshness check: removing a passkey only takes a way in away,
      // and email sign-in always remains.
      .post("/delete", async (c) => {
        assertSameOrigin(c);
        const user = await verifiedUser(c);
        const body = (await c.req.json().catch(() => null)) as { id?: unknown } | null;
        if (typeof body?.id !== "string") throw notFound("Passkey");
        const [row] = await drizzle(c.env.DB)
          .delete(passkeys)
          .where(and(eq(passkeys.id, body.id), eq(passkeys.userId, user.id)))
          .returning();
        if (!row) throw notFound("Passkey");
        // The page passes these to the Signal API so the password manager
        // drops the passkey too, where the browser supports it.
        return c.json(
          { ok: true, credentialId: row.credentialID, userHandle: row.userHandle },
          200,
          { "Cache-Control": "no-store" },
        );
      })
  );
}
