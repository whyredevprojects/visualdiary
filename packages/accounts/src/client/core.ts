// `@workspace/accounts/client/core`: framework-neutral browser helpers. For apps, the session
// helpers in ./session (fetchSession, signOut, updateName, goToLogin, ...); for the login SPA,
// the pending sign-in and emailed-link helpers below.
import { safeNext } from "./safe-next";

export * from "./session";
export { safeNext };

/* ── Emailed sign-in links ─────────────────────────────────────────────── */

/**
 * What the sign-in page remembers for the confirm page, since neither can
 * ride on the emailed link: the address (shown on the page, and prefilled
 * if the code is needed instead) and where to go after signing in.
 */
export interface PendingSignIn {
  email: string;
  next: string;
}

/** The login SPA reads it back itself (apps/accounts/src/client/lib/destination.ts). */
const PENDING_KEY = "accounts:pending-sign-in";

/** Called when a sign-in email is requested. Storage may be unavailable. */
export function rememberPendingSignIn(pending: PendingSignIn): void {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ ...pending, savedAt: Date.now() }));
  } catch {
    // Private mode or blocked storage: the confirm page just knows less.
  }
}

export function forgetPendingSignIn(): void {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {
    // Nothing to do.
  }
}

let heldToken: string | null = null;

/**
 * Reads the link token from the confirm page's URL fragment (#token=…) and
 * strips it from the address bar and history, so it isn't left behind or
 * shared by copying the URL. Makes no request.
 *
 * The token is also kept in memory until `forgetLinkToken()`, so a second
 * call (React StrictMode renders twice) still gets it after the strip.
 */
export function takeLinkToken(): string | null {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const token = params.get("token");
  if (token) heldToken = token;
  if (window.location.hash) {
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${window.location.search}`,
    );
  }
  return heldToken;
}

/** Drops the in-memory token once it has been tried. */
export function forgetLinkToken(): void {
  heldToken = null;
}
