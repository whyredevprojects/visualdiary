import { emailOTPClient, magicLinkClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { safeNext } from "./safe-next";

export { safeNext };

/** better-auth's browser client; it talks to /api/auth on the same origin. */
export function createAccountsClient() {
  return createAuthClient({
    basePath: "/api/auth",
    plugins: [magicLinkClient(), emailOTPClient()],
  });
}

/** Error codes from POST /sign-in/email-otp (better-auth's email-otp plugin). */
export const SIGN_IN_CODE_ERRORS = {
  invalid: "INVALID_OTP",
  expired: "OTP_EXPIRED",
  tooManyAttempts: "TOO_MANY_ATTEMPTS",
} as const;

/**
 * What to tell someone whose code didn't work, from better-auth's error.
 * Shared so both products word it the same way.
 */
export function signInCodeErrorMessage(error: {
  status?: number;
  code?: string | undefined;
  message?: string | undefined;
}): string {
  if (error.status === 429) return "Too many attempts from your network; wait a minute.";
  if (error.code === SIGN_IN_CODE_ERRORS.invalid) {
    // better-auth also answers INVALID_OTP once a code has been used up.
    return "That code isn't right, or it has expired.";
  }
  if (
    error.code === SIGN_IN_CODE_ERRORS.expired ||
    error.code === SIGN_IN_CODE_ERRORS.tooManyAttempts
  ) {
    return "That code can't be used any more. Use the link in the email, or send a new one.";
  }
  // e.g. the email-domain restriction, whose message explains itself.
  return error.message || "Couldn't sign you in. Try again.";
}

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

const PENDING_KEY = "accounts:pending-sign-in";
/** As long as the emailed link and code last; older entries are dropped. */
const PENDING_TTL_MS = 15 * 60 * 1000;

/** Called when a sign-in email is requested. Storage may be unavailable. */
export function rememberPendingSignIn(pending: PendingSignIn): void {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ ...pending, savedAt: Date.now() }));
  } catch {
    // Private mode or blocked storage: the confirm page just knows less.
  }
}

export function readPendingSignIn(): PendingSignIn | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(PENDING_KEY) ?? "null") as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const { email, next, savedAt } = parsed as Record<string, unknown>;
    if (
      typeof email !== "string" ||
      typeof savedAt !== "number" ||
      !(Date.now() - savedAt < PENDING_TTL_MS && savedAt <= Date.now())
    ) {
      forgetPendingSignIn();
      return null;
    }
    return { email, next: safeNext(typeof next === "string" ? next : null) };
  } catch {
    return null;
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

export type ConfirmLinkResult =
  | { ok: true; email: string }
  | { ok: false; status: number; code: string | null; message: string };

/**
 * The confirm page's "Sign in": consumes the token and sets the session
 * cookie. On success, `email` is the account the link signed in.
 */
export async function confirmSignInLink(
  token: string,
  productName: string,
): Promise<ConfirmLinkResult> {
  try {
    const res = await fetch("/api/auth/confirm-link", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    const body = (await res.json().catch(() => null)) as {
      email?: string;
      error?: { code?: string; message?: string };
    } | null;
    if (res.ok) return { ok: true, email: body?.email ?? "" };
    const code = body?.error?.code ?? null;
    let message = "This link has already been used or has expired.";
    if (res.status === 429) message = "Too many attempts from your network; wait a minute.";
    else if (res.status === 403) {
      message = `This sign-in link must be opened in ${productName} itself. Request a new link or enter your code.`;
    } else if (code === "domain_restricted" && body?.error?.message) {
      message = body.error.message;
    }
    return { ok: false, status: res.status, code, message };
  } catch {
    return {
      ok: false,
      status: 0,
      code: null,
      message: "Couldn't reach the server. Check your connection and try again.",
    };
  }
}
