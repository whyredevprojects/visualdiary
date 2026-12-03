// Browser helpers for apps that sign in through the central login page. They
// talk only to the app's own `/api/auth/*` routes (`appAuthRoutes()` from
// `@workspace/accounts/app`) with plain fetch, so no better-auth reaches the
// bundle. Re-exported by `core.ts`.
//
// No imports outside src/client: apps' browser tsconfigs list that directory only.
import { safeNext } from "./safe-next";

/** The signed-in user, as the browser sees them (SessionUser in ../service/api.ts). */
export interface AccountUser {
  id: string;
  email: string;
  name: string;
}

/** Where an app mounts `appAuthRoutes()`. */
export const APP_AUTH_BASE = "/api/auth";

/** A failed call to the app's account routes: an HTTP error, or no network (status 0). */
export class AccountsRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(message);
    this.name = "AccountsRequestError";
  }
}

interface LocationLike {
  origin: string;
  pathname: string;
  search: string;
  hash: string;
  assign(url: string): void;
  replace(url: string): void;
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const browser = globalThis as { location?: LocationLike; localStorage?: StorageLike };

function currentLocation(): LocationLike {
  if (!browser.location) throw new Error("No browser location");
  return browser.location;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  let res: Response;
  try {
    // Same-origin requests carry cookies by default (credentials: "same-origin").
    res = await fetch(`${APP_AUTH_BASE}${path}`, { ...init, headers });
  } catch {
    throw new AccountsRequestError(
      0,
      null,
      "Couldn't reach the server. Check your connection and try again.",
    );
  }
  const body = (await res.json().catch(() => null)) as {
    error?: { code?: string; message?: string };
  } | null;
  if (!res.ok) {
    throw new AccountsRequestError(
      res.status,
      body?.error?.code ?? null,
      body?.error?.message ?? "Something went wrong. Try again.",
    );
  }
  return body as T;
}

/**
 * The signed-in user, or null when signed out. Throws AccountsRequestError
 * when the answer is unknown (offline, server error), so callers can tell
 * "signed out" from "can't tell right now".
 */
export async function fetchSession(): Promise<AccountUser | null> {
  const { user } = await call<{ user: AccountUser | null }>("/session");
  return user;
}

/** Signs out of every app in the suite (in this browser). */
export async function signOut(): Promise<void> {
  await call<unknown>("/sign-out", { method: "POST" });
}

/** Renames the signed-in user everywhere; returns the updated user. */
export async function updateName(name: string): Promise<AccountUser> {
  const { user } = await call<{ user: AccountUser }>("/update-user", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  return user;
}

export interface GoToLoginOptions {
  /** Open the login page on its sign-up variant (asks for a name). */
  mode?: "signup";
}

/** This app's `/api/auth/login` URL, which redirects to the central login page. */
export function loginPath(next?: string | null, options: GoToLoginOptions = {}): string {
  const params = new URLSearchParams({ next: safeNext(next ?? null) });
  if (options.mode === "signup") params.set("mode", "signup");
  return `${APP_AUTH_BASE}/login?${params}`;
}

/**
 * Leaves for the central login page, coming back to `next` (a path on this
 * app; defaults to the current page) once signed in.
 */
export function goToLogin(next?: string | null, options: GoToLoginOptions = {}): void {
  const location = currentLocation();
  const target = next ?? `${location.pathname}${location.search}${location.hash}`;
  location.assign(loginPath(target, options));
}

/**
 * For an app's old `/auth/confirm#token=…` page (links emailed before the
 * cutover): hands the link to the central confirm page. The token stays in
 * the fragment, which the browser carries across the server's redirect.
 */
export function forwardConfirmLink(): void {
  const location = currentLocation();
  location.replace(`${APP_AUTH_BASE}/confirm${location.hash}`);
}

const LAST_USER_KEY = "accounts:last-user-id";

/**
 * Records who is signed in and says whether that differs from the last
 * user seen on this origin. Signing out in one app and in as someone else in
 * another leaves this app's local caches (query cache, drafts, service
 * worker data) holding the first person's data: when this returns true,
 * clear them before showing anything. Storage may be unavailable, in which
 * case this returns false.
 */
export function noteSignedInUser(userId: string): boolean {
  try {
    const storage = browser.localStorage;
    if (!storage) return false;
    const previous = storage.getItem(LAST_USER_KEY);
    if (previous !== userId) storage.setItem(LAST_USER_KEY, userId);
    return previous !== null && previous !== userId;
  } catch {
    return false;
  }
}
