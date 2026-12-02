// The slice of better-auth's browser client the app uses. `auth-client.ts` adapts the real client
// to it (and is loaded lazily, keeping better-auth out of the initial bundle); tests fake it.

/** A failed better-auth call. */
export interface AuthFailure {
  status: number;
  code?: string | undefined;
  message?: string | undefined;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

export interface AuthClientLike {
  /** The signed-in user, or null (no session, or it expired). */
  getSession(): Promise<{ user: SessionUser | null; error: AuthFailure | null }>;
  /** Emails a sign-in link and code; `headers` carries the Turnstile token when required. */
  sendSignInEmail(email: string, headers?: Record<string, string>): Promise<AuthFailure | null>;
  signInWithCode(email: string, code: string): Promise<AuthFailure | null>;
  signOut(): Promise<AuthFailure | null>;
  updateName(name: string): Promise<AuthFailure | null>;
}
