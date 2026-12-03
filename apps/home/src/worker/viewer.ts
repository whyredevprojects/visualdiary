/**
 * Who is signed in, for the home app's pages. Asks the central accounts
 * service over the ACCOUNTS service binding (`sessionFor` from
 * `@workspace/accounts/app`) with the request's Cookie header. The API side
 * (`/api/auth/session`, sign-out) is `appAuthRoutes()`, mounted in app.ts.
 */
import { sessionFor } from "@workspace/accounts/app";
import type { Viewer } from "../shared/viewer";
import type { Env } from "./env";

export interface ViewerResult {
  viewer: Viewer | null;
  /** Renewed session cookies to relay on the page response (usually none). */
  setCookie: string[];
}

/**
 * Who is signed in on this request, or null. If the accounts service can't
 * be reached the page is served in its signed-out form (logged by
 * `sessionFor`): a public page shouldn't fail because sign-in is down, and
 * nothing on it acts on the session.
 */
export async function getViewer(request: Request, env: Env): Promise<ViewerResult> {
  try {
    const session = await sessionFor(env.ACCOUNTS, request);
    if (!session) return { viewer: null, setCookie: [] };
    const { id, name, email } = session.user;
    return { viewer: { id, name, email }, setCookie: session.setCookie };
  } catch {
    return { viewer: null, setCookie: [] };
  }
}
