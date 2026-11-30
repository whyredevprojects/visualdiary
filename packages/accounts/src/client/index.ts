import { emailOTPClient, magicLinkClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

export { safeNext } from "./safe-next";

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
    return "That code isn't right. Check it and try again.";
  }
  if (
    error.code === SIGN_IN_CODE_ERRORS.expired ||
    error.code === SIGN_IN_CODE_ERRORS.tooManyAttempts
  ) {
    return "That code can't be used any more. Send a new one.";
  }
  // e.g. the email-domain restriction, whose message explains itself.
  return error.message || "Couldn't sign you in. Try again.";
}
