/**
 * The SPA page an emailed link opens. The token rides in the fragment, so it
 * never reaches server logs or a Referer header, and the page consumes it
 * only when the person presses "Sign in" (POST /auth/confirm-link). Link
 * scanners (Safe Links, Mimecast…) that fetch or even render the page
 * therefore can't burn it.
 */
export const CONFIRM_PAGE_PATH = "/auth/confirm";

/** `${origin}/auth/confirm#token=…` for a magic-link token. */
export function confirmLinkUrl(origin: string, token: string): string {
  return `${origin}${CONFIRM_PAGE_PATH}#token=${encodeURIComponent(token)}`;
}
