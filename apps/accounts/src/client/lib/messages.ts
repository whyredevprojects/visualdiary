/**
 * What the login pages say when something goes wrong, from the Worker's
 * error codes (plan 16.8) to the copy in docs/home/design.md 3.2 and 3.5.
 * Rules: say what happened, then what to do; never say whether an address
 * has an account.
 */
import { ApiError } from "../api";
import type { PasskeyFailure } from "./passkeys";

export const OFFLINE = "You're offline. Reconnect and try again.";
export const RATE_LIMITED = "Too many attempts from your network. Wait a minute and try again.";
export const DOMAIN_RESTRICTED = "This address can't sign in here.";

export type Tone = "danger" | "info";

export interface Problem {
  message: string;
  /** Danger only for things the person must fix; "expired" is info. */
  tone: Tone;
}

function asApiError(error: unknown): ApiError {
  return error instanceof ApiError ? error : new ApiError(500, null, "");
}

/** Sending the sign-in email (the email step and "Send again"). */
export function sendEmailProblem(error: unknown): Problem {
  const e = asApiError(error);
  if (e.status === 0) return { message: OFFLINE, tone: "danger" };
  if (e.status === 429) return { message: RATE_LIMITED, tone: "danger" };
  switch (e.code) {
    case "domain_restricted":
      return { message: DOMAIN_RESTRICTED, tone: "danger" };
    case "VALIDATION_ERROR":
    case "INVALID_EMAIL":
      return { message: "Enter a valid email address.", tone: "danger" };
    case "captcha_failed":
    case "captcha_unavailable":
      return {
        message: "We couldn't check that you're human. Reload and try again.",
        tone: "danger",
      };
    default:
      return { message: "Couldn't send the email. Try again.", tone: "danger" };
  }
}

/** Checking a 6-digit code. */
export function codeProblem(error: unknown): Problem {
  const e = asApiError(error);
  if (e.status === 0) return { message: OFFLINE, tone: "danger" };
  if (e.status === 429) return { message: RATE_LIMITED, tone: "danger" };
  switch (e.code) {
    case "INVALID_OTP":
      return {
        message: "That code didn't match. Check the newest email and try again.",
        tone: "danger",
      };
    case "OTP_EXPIRED":
      return { message: "That code has expired. Send a new one.", tone: "info" };
    case "TOO_MANY_ATTEMPTS":
      // Two sources share the code: one code's five tries, and the hourly
      // cap for the address. The Worker's message names the address case.
      return /address/i.test(e.message)
        ? {
            message:
              "Codes are paused for this address for a while. The link in the email still works.",
            tone: "info",
          }
        : {
            message: "That code is used up. Send a new one, or use the link in the email.",
            tone: "info",
          };
    case "domain_restricted":
      return { message: DOMAIN_RESTRICTED, tone: "danger" };
    default:
      return { message: "Couldn't sign you in. Try again.", tone: "danger" };
  }
}

export type LinkFailure = "unusable" | "domain_restricted" | "offline" | "rate_limited" | "other";

/** Pressing "Sign in" on the confirm page. */
export function linkFailure(error: unknown): LinkFailure {
  const e = asApiError(error);
  if (e.status === 0) return "offline";
  if (e.status === 429) return "rate_limited";
  if (e.code === "domain_restricted") return "domain_restricted";
  if (e.status === 400) return "unusable";
  return "other";
}

/**
 * `/login?error=…`: where a Google round trip that didn't sign in comes back
 * to (the Worker sends only these codes; see GOOGLE_ERRORS in
 * packages/accounts/src/central/google.ts). Unknown codes get a generic line.
 */
export function loginErrorNotice(code: string | null): Problem | null {
  if (!code) return null;
  switch (code) {
    case "access_denied":
    case "cancelled":
      return { message: "Google sign-in was cancelled.", tone: "info" };
    case "domain_restricted":
      return { message: "That Google account's address can't sign in here.", tone: "danger" };
    case "email_not_verified":
      return {
        message: "Google hasn't verified that address, so it can't sign in. Use email instead.",
        tone: "danger",
      };
    case "google_expired":
      return {
        message: "That Google sign-in took too long or was started elsewhere. Try again.",
        tone: "info",
      };
    case "google_failed":
      return {
        message: "Couldn't sign you in with Google. Try again, or use email.",
        tone: "danger",
      };
    default:
      return { message: "That sign-in didn't work. Try again.", tone: "danger" };
  }
}

/** "Sign in with Google" or "Connect" couldn't get the Google URL. */
export function startGoogleProblem(error: unknown): Problem {
  const e = asApiError(error);
  if (e.status === 0) return { message: OFFLINE, tone: "danger" };
  if (e.status === 429) return { message: RATE_LIMITED, tone: "danger" };
  return {
    message: "Google sign-in isn't available right now. Try again, or use email.",
    tone: "danger",
  };
}

/** `/account?google_error=…`: Connect Google came back without connecting. */
export function connectGoogleProblem(code: string | null): Problem | null {
  if (!code) return null;
  switch (code) {
    case "access_denied":
      return { message: "Google wasn't connected.", tone: "info" };
    case "google_in_use":
      return {
        message: "That Google account already signs in to another Desk Drawer account.",
        tone: "danger",
      };
    case "email_not_verified":
      return {
        message: "Google hasn't verified that account's address, so it can't be connected.",
        tone: "danger",
      };
    case "domain_restricted":
      return { message: "That Google account's address can't sign in here.", tone: "danger" };
    case "google_expired":
      return { message: "That took too long. Try again.", tone: "info" };
    default:
      return { message: "Couldn't connect Google. Try again.", tone: "danger" };
  }
}

/** "Sign in with a passkey" (design 3.1, 3.5). Null: say nothing. */
export function passkeySignInProblem(kind: PasskeyFailure): Problem | null {
  switch (kind) {
    case "aborted":
      return null;
    case "cancelled":
      // Cancelled and "no passkey here" look the same to the page, by design.
      return { message: "No passkey was used. You can sign in with email instead.", tone: "info" };
    case "unsupported":
      return {
        message: "This browser can't use passkeys. Sign in with email instead.",
        tone: "info",
      };
    case "not_found":
      return {
        message:
          "That passkey isn't linked to an account any more. Sign in with email instead, then add a new one.",
        tone: "info",
      };
    case "domain_restricted":
      return { message: DOMAIN_RESTRICTED, tone: "danger" };
    case "offline":
      return { message: OFFLINE, tone: "danger" };
    case "rate_limited":
      return { message: RATE_LIMITED, tone: "danger" };
    default:
      return {
        message: "Couldn't sign you in with that passkey. Try again, or use email.",
        tone: "danger",
      };
  }
}

/** "Add a passkey" (design 3.4, 3.7). Null: say nothing. */
export function addPasskeyProblem(kind: PasskeyFailure): Problem | null {
  switch (kind) {
    case "aborted":
      return null;
    case "cancelled":
      return { message: "No passkey was added.", tone: "info" };
    case "exists":
      return {
        message: "This device or password manager already has a passkey for your account.",
        tone: "info",
      };
    case "unsupported":
      return { message: "This browser can't make passkeys.", tone: "info" };
    case "not_fresh":
      return { message: "For your security, confirm it's you first.", tone: "info" };
    case "offline":
      return { message: OFFLINE, tone: "danger" };
    case "rate_limited":
      return { message: RATE_LIMITED, tone: "danger" };
    case "signed_out":
      return { message: "Your session ended. Sign in again to add a passkey.", tone: "danger" };
    default:
      return { message: "Couldn't add the passkey. Try again.", tone: "danger" };
  }
}
