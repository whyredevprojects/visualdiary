import { vi } from "vitest";
import type { AuthService } from "../app/auth/auth.service";
import type { AuthClientLike, AuthFailure, SessionUser } from "../app/auth/auth-types";
import type { UserDto } from "../app/shared/team-api";

export const ANN: UserDto = { id: "user-ann", email: "ann@example.com", name: "Ann Example" };

/** A better-auth client stand-in: every call succeeds unless a test says otherwise. */
export function createFakeAuthClient(user: SessionUser | null = null) {
  return {
    getSession: vi.fn<AuthClientLike["getSession"]>(async () => ({ user, error: null })),
    sendSignInEmail: vi.fn<AuthClientLike["sendSignInEmail"]>(async () => null),
    signInWithCode: vi.fn<AuthClientLike["signInWithCode"]>(async () => null),
    signOut: vi.fn<AuthClientLike["signOut"]>(async () => null),
    updateName: vi.fn<AuthClientLike["updateName"]>(async () => null),
  } satisfies AuthClientLike;
}

export type FakeAuthClient = ReturnType<typeof createFakeAuthClient>;

export const verified = (u: UserDto = ANN): SessionUser => ({ ...u, emailVerified: true });

export const failure = (status: number, code?: string, message?: string): AuthFailure => ({
  status,
  code,
  message,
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
