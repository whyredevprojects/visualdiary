/**
 * The accounts Worker's RPC surface, as app Workers see it through their
 * `ACCOUNTS` service binding. Types and constants only: no better-auth, no
 * Workers runtime imports, so any app (including Planning Poker's TS 6
 * build) can type its binding from this file alone.
 *
 * Apps declare the binding as `ACCOUNTS: AccountsApi` (not
 * `Service<typeof AccountsService>`: the implementing class lives in
 * apps/accounts, which apps must not import). Every method is a plain
 * async function over structured-clonable data, so the RPC stub matches
 * this interface exactly.
 *
 * Both the real service (apps/accounts) and the fake
 * (testing/fake-accounts-worker.mjs) implement it.
 */

/** The wrangler service name and entrypoint apps bind to. */
export const ACCOUNTS_SERVICE = "accounts";
export const ACCOUNTS_ENTRYPOINT = "AccountsService";

/** `getUsers` refuses more ids than this. */
export const GET_USERS_MAX = 100;

/** Display names are 1–NAME_MAX characters after trimming. */
export const NAME_MAX = 80;

/** The signed-in user, as apps see them. */
export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

export interface SessionResult {
  user: SessionUser;
  /**
   * Set-Cookie header values the app must relay unchanged on its response
   * (non-empty when the session was renewed). They carry the cookie's own
   * Domain, so relaying from any app host works.
   */
  setCookie: string[];
}

export interface SignOutResult {
  /** Set-Cookie values that expire the session cookie; relay them. */
  setCookie: string[];
}

export type UpdateNameResult =
  | { ok: true; user: SessionUser }
  | { ok: false; error: "unauthorized" | "invalid_name"; message: string };

export interface UserName {
  id: string;
  name: string;
}

/** "fake" only from testing/fake-accounts-worker.mjs. */
export type AccountsServiceKind = "accounts" | "fake";

export interface AccountsApi {
  /** Which implementation is bound. Apps mount the dev sign-in form only for "fake". */
  kind(): Promise<AccountsServiceKind>;
  /**
   * The session the request's Cookie header carries, or null unless it is a
   * live session of a user with a verified email. Pass the whole header.
   */
  getSession(cookie: string | null): Promise<SessionResult | null>;
  /** Ends the session (if any) and returns the expiring cookie, suite-wide. */
  signOut(cookie: string | null): Promise<SignOutResult>;
  /** Renames the session's user; the name is trimmed and must be 1–NAME_MAX characters. */
  updateName(cookie: string | null, name: string): Promise<UpdateNameResult>;
  /**
   * Display names for up to GET_USERS_MAX ids (more is an error). Unknown
   * ids are left out; the order is not significant.
   */
  getUsers(ids: string[]): Promise<UserName[]>;
}

export interface DevSignInOptions {
  /** Name for a new user (default: derived from the address). Ignored for existing users. */
  name?: string;
  /** Simulate renewal: every getSession of this session returns a Set-Cookie. */
  renew?: boolean;
}

export interface DevSignInResult extends SessionResult {
  /** `name=value`, ready for a test request's Cookie header. */
  cookie: string;
}

/** The fake's extra, test- and dev-only method. The real service has no such method. */
export interface FakeAccountsApi extends AccountsApi {
  /** Signs in (creating the user if needed) without email. */
  devSignIn(email: string, options?: DevSignInOptions): Promise<DevSignInResult>;
}
