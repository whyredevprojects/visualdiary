/**
 * The login pages' HTTP client: every request the SPA makes to the accounts
 * Worker, typed after plan section 16.8 (docs/accounts/central-login-plan.md).
 *
 * Pages never call `fetch` themselves. They get an `AccountsClient` from
 * context (`ClientProvider`), so unit tests and the screenshot suite can
 * swap in a fake without a Worker.
 */

/** GET /api/config: what the sign-in page needs for a given `return_to`. */
export interface PublicConfig {
  /** Turnstile site key; null when the check is off. */
  turnstileSiteKey: string | null;
  /** Google sign-in configured on the Worker. */
  google: boolean;
  /** Passkeys enabled (M8); a Worker that doesn't send it means "off". */
  passkeys: boolean;
  /** The app `return_to` resolved to (the home app when invalid). */
  app: { id: string; name: string; accent: string; accentText: string };
  /** The validated destination (the home URL when invalid). */
  returnTo: string;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

/**
 * A failed request. `status` 0 means no response (offline, blocked);
 * `code` is the Worker's `error.code`, or null when the body had none.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface SendEmailInput {
  email: string;
  /** Sign-up only: names a new account. */
  name?: string | undefined;
  /** The absolute destination; the Worker validates it and brands the email. */
  returnTo: string;
  /** Turnstile token, when the check is on. */
  turnstileToken?: string | null | undefined;
}

export interface VerifyCodeInput {
  email: string;
  otp: string;
  name?: string | undefined;
}

/** A passkey on the account page (GET /api/auth/passkey/list). */
export interface PasskeyView {
  id: string;
  name: string;
  /** Milliseconds since the epoch. */
  createdAt: number;
  lastUsedAt: number | null;
  /** Synced through a password manager; else bound to one device. */
  synced: boolean;
  credentialId: string;
  userHandle: string | null;
}

export interface PasskeyList {
  passkeys: PasskeyView[];
  /** False when adding one first needs an email code (session older than a day). */
  fresh: boolean;
  rpId: string | null;
}

/** The account page's Google row (GET /api/auth/google). */
export interface GoogleStatus {
  /** The connected Google account, or null. */
  account: { email: string | null; connectedAt: number } | null;
  /** False when connecting first needs an email code (session older than a day). */
  fresh: boolean;
}

export interface AccountsClient {
  config(returnTo: string | null): Promise<PublicConfig>;
  sendSignInEmail(input: SendEmailInput): Promise<void>;
  verifyCode(input: VerifyCodeInput): Promise<{ email: string }>;
  confirmLink(token: string): Promise<{ email: string; redirect: string }>;
  session(): Promise<SessionUser | null>;
  signOut(): Promise<void>;
  /** Ends every session of this user on every device (and this one). */
  signOutEverywhere(): Promise<void>;
  updateName(name: string): Promise<SessionUser>;
  /**
   * Google: returns the URL to send the browser to. Only the destination is
   * sent; the Worker validates it and builds the callback URLs itself.
   */
  googleSignIn(input: { returnTo: string }): Promise<{ url: string }>;
  /** The account page's Google row. */
  googleStatus(): Promise<GoogleStatus>;
  /** Connect Google: the URL to send the browser to; 403 SESSION_NOT_FRESH when the session is old. */
  connectGoogle(): Promise<{ url: string }>;
  disconnectGoogle(): Promise<void>;
  /** Options for navigator.credentials.get (sets the challenge cookie). */
  passkeyAuthenticationOptions(): Promise<unknown>;
  /** Signs in with an assertion; the page then goes through /api/continue. */
  passkeySignIn(response: unknown): Promise<{ email: string }>;
  /** Options for navigator.credentials.create; 403 SESSION_NOT_FRESH when the session is old. */
  passkeyRegistrationOptions(): Promise<unknown>;
  passkeyRegister(response: unknown): Promise<PasskeyView>;
  passkeys(): Promise<PasskeyList>;
  renamePasskey(id: string, name: string): Promise<PasskeyView>;
  /** Returns what the Signal API needs to tell the password manager. */
  deletePasskey(id: string): Promise<{ credentialId: string; userHandle: string | null }>;
}

/** The Worker's endpoints (plan 16.8). */
export const ENDPOINTS = {
  config: "/api/config",
  sendEmail: "/api/auth/sign-in/magic-link",
  verifyCode: "/api/auth/sign-in/email-otp",
  confirmLink: "/api/auth/confirm-link",
  continue: "/api/continue",
  session: "/api/auth/session",
  signOut: "/api/auth/sign-out",
  /** Not in 16.8 yet: the account page's "Sign out everywhere". */
  revokeSessions: "/api/auth/revoke-sessions",
  /** Not in 16.8 yet: the account page's name field. */
  updateUser: "/api/auth/update-user",
  /** M6: every Google route is 404 unless Google is configured. */
  social: "/api/auth/sign-in/social",
  google: "/api/auth/google",
  googleLink: "/api/auth/google/link",
  googleUnlink: "/api/auth/google/unlink",
  passkeyAuthOptions: "/api/auth/passkey/generate-authenticate-options",
  passkeySignIn: "/api/auth/passkey/sign-in",
  passkeyRegisterOptions: "/api/auth/passkey/generate-register-options",
  passkeyRegister: "/api/auth/passkey/verify-registration",
  passkeys: "/api/auth/passkey/list",
  passkeyRename: "/api/auth/passkey/rename",
  passkeyDelete: "/api/auth/passkey/delete",
} as const;

export const TURNSTILE_HEADER = "X-Turnstile-Token";

/** Where a successful sign-in leaves for: the Worker re-validates and 302s. */
export function continueUrl(returnTo: string): string {
  return `${ENDPOINTS.continue}?return_to=${encodeURIComponent(returnTo)}`;
}

const OFFLINE_MESSAGE = "You're offline. Reconnect and try again.";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  if (init.body !== undefined) headers.set("content-type", "application/json");
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, null, OFFLINE_MESSAGE);
  }
  const body = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) throw errorFrom(res.status, body);
  return body as T;
}

/**
 * Reads `{ error: { code, message } }` (16.8). better-auth's bare
 * `{ code, message }` is accepted too, in case one slips through.
 */
export function errorFrom(status: number, body: unknown): ApiError {
  const record = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const inner = (
    record.error && typeof record.error === "object" ? record.error : record
  ) as Record<string, unknown>;
  const code = typeof inner.code === "string" ? inner.code : null;
  const message =
    typeof inner.message === "string" && inner.message
      ? inner.message
      : "Something went wrong. Try again.";
  return new ApiError(status, status === 429 ? (code ?? "rate_limited") : code, message);
}

const post = (body?: unknown): RequestInit => ({
  method: "POST",
  body: JSON.stringify(body ?? {}),
});

export const httpClient: AccountsClient = {
  async config(returnTo) {
    const query = returnTo ? `?return_to=${encodeURIComponent(returnTo)}` : "";
    const config = await request<Partial<PublicConfig> & Pick<PublicConfig, "app" | "returnTo">>(
      `${ENDPOINTS.config}${query}`,
    );
    return {
      turnstileSiteKey: config.turnstileSiteKey ?? null,
      google: config.google === true,
      passkeys: config.passkeys === true,
      app: config.app,
      returnTo: config.returnTo,
    };
  },

  async sendSignInEmail({ email, name, returnTo, turnstileToken }) {
    const init = post({ email, ...(name ? { name } : {}), metadata: { returnTo } });
    if (turnstileToken) init.headers = { [TURNSTILE_HEADER]: turnstileToken };
    await request(ENDPOINTS.sendEmail, init);
  },

  async verifyCode({ email, otp, name }) {
    const body = await request<{ email?: string }>(
      ENDPOINTS.verifyCode,
      post({ email, otp, ...(name ? { name } : {}) }),
    );
    return { email: body?.email ?? email };
  },

  async confirmLink(token) {
    const body = await request<{ email?: string; redirect?: string }>(
      ENDPOINTS.confirmLink,
      post({ token }),
    );
    return { email: body?.email ?? "", redirect: body?.redirect ?? "/" };
  },

  async session() {
    const body = await request<{ user: SessionUser | null } | null>(ENDPOINTS.session);
    return body?.user ?? null;
  },

  async signOut() {
    await request(ENDPOINTS.signOut, post());
  },

  async signOutEverywhere() {
    await request(ENDPOINTS.revokeSessions, post());
    // The revoked session's cookie is still in this browser: expire it too.
    await request(ENDPOINTS.signOut, post()).catch(() => undefined);
  },

  async updateName(name) {
    const body = await request<{ user?: SessionUser }>(ENDPOINTS.updateUser, post({ name }));
    if (!body?.user) throw new ApiError(500, null, "Couldn't save your name. Try again.");
    return body.user;
  },

  async googleSignIn({ returnTo }) {
    const body = await request<{ url?: string }>(
      ENDPOINTS.social,
      post({ provider: "google", returnTo }),
    );
    if (!body?.url) throw new ApiError(500, null, "Google sign-in isn't available right now.");
    return { url: body.url };
  },

  googleStatus() {
    return request<GoogleStatus>(ENDPOINTS.google);
  },

  async connectGoogle() {
    const body = await request<{ url?: string }>(ENDPOINTS.googleLink, post());
    if (!body?.url) throw new ApiError(500, null, "Google sign-in isn't available right now.");
    return { url: body.url };
  },

  async disconnectGoogle() {
    await request(ENDPOINTS.googleUnlink, post());
  },

  passkeyAuthenticationOptions() {
    return request<unknown>(ENDPOINTS.passkeyAuthOptions);
  },

  async passkeySignIn(response) {
    const body = await request<{ email?: string }>(ENDPOINTS.passkeySignIn, post({ response }));
    return { email: body?.email ?? "" };
  },

  passkeyRegistrationOptions() {
    return request<unknown>(ENDPOINTS.passkeyRegisterOptions);
  },

  async passkeyRegister(response) {
    const body = await request<{ passkey?: PasskeyView }>(
      ENDPOINTS.passkeyRegister,
      post({ response }),
    );
    if (!body?.passkey) throw new ApiError(500, null, "Couldn't save the passkey. Try again.");
    return body.passkey;
  },

  passkeys() {
    return request<PasskeyList>(ENDPOINTS.passkeys);
  },

  async renamePasskey(id, name) {
    const body = await request<{ passkey?: PasskeyView }>(
      ENDPOINTS.passkeyRename,
      post({ id, name }),
    );
    if (!body?.passkey) throw new ApiError(500, null, "Couldn't rename the passkey. Try again.");
    return body.passkey;
  },

  async deletePasskey(id) {
    const body = await request<{ credentialId?: string; userHandle?: string | null }>(
      ENDPOINTS.passkeyDelete,
      post({ id }),
    );
    return { credentialId: body?.credentialId ?? "", userHandle: body?.userHandle ?? null };
  },
};
