import { APP_AUTH_PATH, loginUrl } from "@workspace/accounts/app";
import type { Env } from "./env";

/**
 * Where `/login` (`/sign-in`, `/sign-up`) sends people: the central login
 * page on the accounts Worker, returning to `next` on this app
 * (central-login-plan.md 2.2). The return destination is built from
 * APP_ORIGIN, never from the request, and the accounts Worker validates it
 * again against its registry.
 *
 * With the fake accounts service bound (solo `pnpm dev`, tests, e2e) there
 * is no login page to go to, so this goes through `/api/auth/login`, which
 * sends it on to the dev sign-in form.
 */
export async function signInUrl(
  env: Env,
  next: string | null | undefined,
  mode: "signup" | undefined,
): Promise<string> {
  if (await isFake(env)) {
    const params = new URLSearchParams({ next: next ?? "/" });
    if (mode) params.set("mode", mode);
    return `${APP_AUTH_PATH}/login?${params}`;
  }
  return loginUrl(env, next, mode ? { mode } : {});
}

/** The account page, which lives on the accounts Worker. */
export function accountUrl(env: Pick<Env, "ACCOUNTS_URL">): string {
  return new URL("/account", env.ACCOUNTS_URL).toString();
}

async function isFake(env: Env): Promise<boolean> {
  try {
    return (await env.ACCOUNTS.kind()) === "fake";
  } catch {
    return false;
  }
}
