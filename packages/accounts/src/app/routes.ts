import { type Context, Hono } from "hono";
import { safeNext } from "../client/safe-next";
import { badRequest, notFound, unauthorized } from "../server/errors";
import type { AccountsApi, FakeAccountsApi } from "../service/api";
import { NAME_MAX } from "../service/api";
import { devLoginPage } from "./dev-login";
import {
  type AccountsAppEnv,
  type AuthUser,
  accountsUnavailable,
  type LoginOptions,
  loginUrl,
  sameOriginOnly,
  sessionFor,
  withSetCookies,
} from "./middleware";

/** Body of `GET /session`. */
export interface SessionResponse {
  user: AuthUser | null;
}

/** Body of `POST /update-user`. */
export interface UpdateUserResponse {
  user: AuthUser;
}

/** Where `appAuthRoutes()` must be mounted: the client helpers call these paths. */
export const APP_AUTH_PATH = "/api/auth";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** True only when the fake is bound; a failing service counts as the real one. */
async function isFake(accounts: AccountsApi): Promise<boolean> {
  try {
    return (await accounts.kind()) === "fake";
  } catch {
    return false;
  }
}

function loginOptions(mode: string | undefined): LoginOptions {
  return mode === "signup" ? { mode: "signup" } : {};
}

/** `/api/auth/dev-login?next=…[&mode=signup]` on this app. */
function devLoginPath(next: string, mode: string | undefined): string {
  const params = new URLSearchParams({ next });
  if (mode === "signup") params.set("mode", "signup");
  return `${APP_AUTH_PATH}/dev-login?${params}`;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The account routes every app mounts at `/api/auth` (APP_AUTH_PATH):
 *
 * - `GET /session` → `{ user | null }`, relaying a renewed cookie.
 * - `POST /sign-out` → ends the session suite-wide, relays the expiring cookie.
 * - `POST /update-user` `{ name }` → `{ user }`.
 * - `GET /login?next=/path[&mode=signup]` → 302 to the central login page,
 *   returning to `APP_ORIGIN + next`.
 * - `GET /confirm` → 302 to the central confirm page. Browsers keep the
 *   URL fragment (`#token=…`) across a redirect whose Location has none, so
 *   an app's old `/auth/confirm#token=…` page can forward here.
 * - `GET|POST /dev-login`: a plain sign-in form, only when the bound
 *   service is the fake (local dev and e2e); 404 otherwise. `/login` and
 *   `/confirm` point here instead when the fake is bound.
 *
 * POSTs are same-origin only (this router applies `sameOriginOnly` itself,
 * since apps mount it before their own).
 */
export function appAuthRoutes() {
  return new Hono<AccountsAppEnv>()
    .use(sameOriginOnly)
    .get("/session", async (c) => {
      const session = await sessionFor(c.env.ACCOUNTS, c.req.raw);
      const body: SessionResponse = { user: session?.user ?? null };
      return withSetCookies(c.json(body, 200, NO_STORE), session?.setCookie ?? []);
    })
    .post("/sign-out", async (c) => {
      let setCookie: string[];
      try {
        ({ setCookie } = await c.env.ACCOUNTS.signOut(c.req.header("Cookie") ?? null));
      } catch {
        throw accountsUnavailable();
      }
      return withSetCookies(c.json({ ok: true }, 200, NO_STORE), setCookie);
    })
    .post("/update-user", async (c) => {
      const body = (await c.req.json().catch(() => null)) as { name?: unknown } | null;
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      if (!name || name.length > NAME_MAX) {
        const message = `Name must be 1–${NAME_MAX} characters`;
        throw badRequest(message, { name: message });
      }
      const result = await c.env.ACCOUNTS.updateName(c.req.header("Cookie") ?? null, name).catch(
        () => {
          throw accountsUnavailable();
        },
      );
      if (!result.ok) {
        if (result.error === "unauthorized") throw unauthorized();
        throw badRequest(result.message, { name: result.message });
      }
      const response: UpdateUserResponse = { user: result.user };
      return c.json(response, 200, NO_STORE);
    })
    .get("/login", async (c) => {
      const next = safeNext(c.req.query("next") ?? null, c.env.APP_ORIGIN);
      const mode = c.req.query("mode");
      const target = (await isFake(c.env.ACCOUNTS))
        ? devLoginPath(next, mode)
        : loginUrl(c.env, next, loginOptions(mode));
      c.header("Cache-Control", "no-store");
      return c.redirect(target, 302);
    })
    .get("/confirm", async (c) => {
      const target = (await isFake(c.env.ACCOUNTS))
        ? devLoginPath("/", undefined)
        : new URL("/auth/confirm", c.env.ACCOUNTS_URL).toString();
      c.header("Cache-Control", "no-store");
      c.header("Referrer-Policy", "no-referrer");
      return c.redirect(target, 302);
    })
    .get("/dev-login", async (c) => {
      if (!(await isFake(c.env.ACCOUNTS))) throw notFound("Page");
      const next = safeNext(c.req.query("next") ?? null, c.env.APP_ORIGIN);
      return devLoginHtml(c, next, c.req.query("mode") === "signup", null, 200);
    })
    .post("/dev-login", async (c) => {
      if (!(await isFake(c.env.ACCOUNTS))) throw notFound("Page");
      const form = await c.req.parseBody();
      const { email: rawEmail, name: rawName, next: rawNext, mode } = form;
      const email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
      const name = typeof rawName === "string" ? rawName.trim() : "";
      const next = safeNext(typeof rawNext === "string" ? rawNext : null, c.env.APP_ORIGIN);
      const signup = mode === "signup";
      if (!EMAIL_PATTERN.test(email)) {
        return devLoginHtml(c, next, signup, "Enter an email address.", 400);
      }
      if (name.length > NAME_MAX) {
        return devLoginHtml(c, next, signup, `Names are at most ${NAME_MAX} characters.`, 400);
      }
      const fake = c.env.ACCOUNTS as FakeAccountsApi;
      const { setCookie } = await fake.devSignIn(email, name ? { name } : {});
      return withSetCookies(c.redirect(next, 303), setCookie);
    });
}

function devLoginHtml(
  c: Context,
  next: string,
  signup: boolean,
  error: string | null,
  status: 200 | 400,
): Response {
  return c.html(devLoginPage({ next, signup, error }), status, {
    "Cache-Control": "no-store",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
  });
}
