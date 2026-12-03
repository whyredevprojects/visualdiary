/**
 * Session detection for the home app, behind one small interface.
 *
 * TODO(central login): wire these to the app-side auth contract in
 * `packages/accounts` (docs/accounts/central-login-plan.md §2.2, with the
 * file list in §11 "Each React app"). At merge time:
 *
 *   - `getViewer` becomes `env.ACCOUNTS.getSession(request.headers.get("cookie"))`
 *     over the `ACCOUNTS` service binding (add it to wrangler.jsonc and Env),
 *     mapping the returned user to `Viewer`. Any `setCookie` it returns
 *     (session refresh) must be appended to the page response; return it
 *     alongside the viewer if the contract hands one back.
 *   - `signOut` becomes the contract's `signOut` RPC, relaying the expiring
 *     cookie it returns. Alternatively mount `appAuthRoutes()` at
 *     `/api/auth` and delete the two local routes in app.ts.
 *   - The dev stub below (and `STUB_VIEWER`, the `dd_stub_viewer` cookie and
 *     the e2e helper that sets it) is replaced by the testing fake in
 *     `@workspace/accounts/testing`.
 *
 * Until then nobody is ever signed in on a production build: `getViewer`
 * always answers null there, so the home page shows the signed-out drawer.
 */
import type { Viewer } from "../shared/viewer";
import type { Env } from "./env";

/** The cookie that stands in for a session in local development and tests. */
export const STUB_COOKIE = "dd_stub_viewer";

/** The user the dev stub signs in as. */
export const STUB_USER: Viewer = {
  id: "stub-user",
  name: "Ada Lovelace",
  email: "ada@example.com",
};

/** Who is signed in on this request, or null. */
export async function getViewer(request: Request, env: Env): Promise<Viewer | null> {
  if (stubEnabled(env) && readCookie(request, STUB_COOKIE) === "1") return STUB_USER;
  return null;
}

/**
 * Ends the session this request carries. Returns the `Set-Cookie` values to
 * relay to the browser.
 */
export async function signOut(_request: Request, env: Env): Promise<string[]> {
  if (stubEnabled(env)) return [`${STUB_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`];
  return [];
}

/**
 * The stub only works in dev servers and tests: `vite build` replaces
 * `import.meta.env.DEV` with false, so in the deployed bundle this function
 * is `return false`. Even in dev it needs STUB_VIEWER=1 (set only by
 * .dev.vars.e2e and vitest.config.ts).
 */
function stubEnabled(env: Env): boolean {
  return import.meta.env.DEV && env.STUB_VIEWER === "1";
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}
