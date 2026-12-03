import type { Env } from "./env";

/**
 * A same-origin path to come back to after sign-in, or "/". Only plain
 * absolute paths pass: no scheme, no protocol-relative `//host`, no
 * backslashes (browsers treat `/\host` as `//host`), no control characters.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || next.length > 512) return "/";
  if (!next.startsWith("/") || next.startsWith("//")) return "/";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting them is the point
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return "/";
  return next;
}

/**
 * The central sign-in page, returning to `next` on this app afterwards
 * (docs/accounts/central-login-plan.md §2.2–2.3). The return destination is
 * built from this app's configured origin, never from the request, and the
 * accounts Worker validates it again against its registry.
 */
export function loginUrl(env: Env, next?: string | null): string {
  const url = new URL("/login", env.ACCOUNTS_URL);
  url.searchParams.set("return_to", `${env.APP_ORIGIN}${safeNext(next)}`);
  return url.toString();
}

/** The account page, which lives on the accounts Worker. */
export function accountUrl(env: Env): string {
  return new URL("/account", env.ACCOUNTS_URL).toString();
}
