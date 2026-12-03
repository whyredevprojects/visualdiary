import type { Provider } from "@angular/core";
import { AccountsRequestError, type AccountUser } from "@workspace/accounts/client/core";
import { vi } from "vitest";
import { ACCOUNTS_CLIENT, type AccountsClient, type AuthService } from "../app/auth/auth.service";
import type { UserDto } from "../app/shared/team-api";

export const ANN: UserDto = { id: "user-ann", email: "ann@example.com", name: "Ann Example" };

/**
 * A stand-in for `@workspace/accounts/client/core` as the app uses it (ACCOUNTS_CLIENT), with
 * the behaviour of the app's `/api/auth/*` routes in front of the fake accounts service: a
 * session for `user` (or none), sign-out ends it, renames stick, and `noteSignedInUser`
 * remembers the last user like the real one. Navigations (`goToLogin`, `forwardConfirmLink`)
 * are only recorded. Every method is a spy a test can override.
 */
export function createFakeAccounts(user: AccountUser | null = null) {
  let current: AccountUser | null = user ? { ...user } : null;
  let lastUserId: string | null = null;
  return {
    get user(): AccountUser | null {
      return current;
    },
    set user(next: AccountUser | null) {
      current = next ? { ...next } : null;
    },
    fetchSession: vi.fn<AccountsClient["fetchSession"]>(async () =>
      current ? { ...current } : null,
    ),
    signOut: vi.fn<AccountsClient["signOut"]>(async () => {
      current = null;
    }),
    updateName: vi.fn<AccountsClient["updateName"]>(async (name) => {
      if (!current) throw new AccountsRequestError(401, "unauthorized", "Please sign in");
      const trimmed = name.trim();
      if (!trimmed || trimmed.length > 80) {
        throw new AccountsRequestError(400, "bad_request", "Name must be 1–80 characters");
      }
      current = { ...current, name: trimmed };
      return { ...current };
    }),
    goToLogin: vi.fn<AccountsClient["goToLogin"]>(),
    forwardConfirmLink: vi.fn<AccountsClient["forwardConfirmLink"]>(),
    noteSignedInUser: vi.fn<AccountsClient["noteSignedInUser"]>((id) => {
      const switched = lastUserId !== null && lastUserId !== id;
      lastUserId = id;
      return switched;
    }),
  } satisfies AccountsClient & { user: AccountUser | null };
}

export type FakeAccounts = ReturnType<typeof createFakeAccounts>;

/** Provides `accounts` as the app's ACCOUNTS_CLIENT. */
export const provideFakeAccounts = (accounts: FakeAccounts = createFakeAccounts()): Provider => ({
  provide: ACCOUNTS_CLIENT,
  useValue: accounts,
});

/** Puts an AuthService straight into the signed-in state (no session request). */
export function signIn(auth: AuthService, user: UserDto = ANN): void {
  auth.user.set(user);
  auth.status.set("signed-in");
}

/** A `fetch` Response with a JSON body. */
export function jsonResponse(status: number, body: unknown): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
