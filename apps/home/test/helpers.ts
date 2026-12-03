import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import type { AccountsApi, DevSignInOptions, FakeAccountsApi } from "@workspace/accounts/service";
import { app } from "../src/worker/app";
import type { Env } from "../src/worker/env";

export const ORIGIN = "https://home.test";

/** A prerendered page, as the assets layer would serve it. */
export const PAGE_HTML = `<!doctype html>
<html lang="en"><head><title>Desk Drawer</title></head>
<body><div id="root"><h1>Small tools for the working day.</h1></div></body></html>`;

/**
 * Stands in for the assets binding: `/`, `/about`, `/privacy` and `/terms` are pages,
 * `/favicon.svg` is a file, anything else is the 404 page.
 */
export const fakeAssets = {
  async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    if (pathname === "/favicon.svg") {
      return new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } });
    }
    const known = ["/", "/about", "/privacy", "/terms"].includes(pathname);
    if (known && request.headers.get("If-None-Match") === '"v1"') {
      return new Response(null, { status: 304, headers: { ETag: '"v1"' } });
    }
    return new Response(PAGE_HTML, {
      status: known ? 200 : 404,
      headers: { "Content-Type": "text/html; charset=utf-8", ETag: '"v1"' },
    });
  },
} as unknown as Fetcher;

/** Sends a request to the Worker with the test bindings and fake assets. */
export async function send(
  path: string,
  init: RequestInit = {},
  overrides: Partial<Env> = {},
): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await app.fetch(
    new Request(new URL(path, ORIGIN), init),
    { ...(env as unknown as Env), ASSETS: fakeAssets, ...overrides },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

/** The fake accounts service the test pool binds as ACCOUNTS (vitest.config.ts). */
export const accounts = (env as unknown as { ACCOUNTS: FakeAccountsApi }).ACCOUNTS;

export const ADA = { name: "Ada Lovelace", email: "ada@example.com" };

/**
 * Signs in through the fake accounts service and returns the user and a
 * Cookie header that carries the session.
 */
export async function signIn(
  email = ADA.email,
  options: DevSignInOptions = { name: ADA.name },
): Promise<{ user: { id: string; email: string; name: string }; headers: { Cookie: string } }> {
  const session = await accounts.devSignIn(email, options);
  return { user: session.user, headers: { Cookie: session.cookie } };
}

/**
 * Stands in for the real accounts service (kind "accounts"): no dev
 * sign-in form, `/login` goes straight to the login origin. `getSession`
 * answers as given; a thrown error simulates the service being down.
 */
export function realAccounts(
  getSession: AccountsApi["getSession"] = async () => null,
): AccountsApi {
  return {
    kind: async () => "accounts",
    getSession,
    signOut: async () => ({ setCookie: [] }),
    updateName: async () => ({ ok: false, error: "unauthorized", message: "Please sign in" }),
    getUsers: async () => [],
  };
}
