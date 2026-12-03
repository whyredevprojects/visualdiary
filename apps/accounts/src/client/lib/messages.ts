/**
 * What the login pages say when something goes wrong, from the Worker's
 * error codes (plan 16.8) to the copy in docs/home/design.md 3.2 and 3.5.
 * Rules: say what happened, then what to do; never say whether an address
 * has an account.
 */
import { ApiError } from "../api";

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
 * `/login?error=…`: where better-auth's `onAPIError.errorURL` (and Google's
 * error callback) send people. Unknown codes get a generic line.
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
        message: "Google hasn't verified that address. Sign in with email instead.",
        tone: "danger",
      };
    default:
      return { message: "That sign-in didn't work. Try again.", tone: "danger" };
  }
}
