import { computed, Injectable, InjectionToken, inject, signal } from "@angular/core";
import {
  type ConfirmLinkResult,
  confirmSignInLink,
  forgetPendingSignIn,
  rememberPendingSignIn,
  signInCodeErrorMessage,
} from "@workspace/accounts/client/core";
import type { UserDto } from "../shared/team-api";
import type { AuthClientLike, AuthFailure } from "./auth-types";

export const PRODUCT_NAME = "Planning Poker";

/** Account names: what the shared account system accepts (1–80 characters, trimmed). */
export const ACCOUNT_NAME_MAX = 80;

/** Loads the better-auth client on first use (a lazy chunk). Tests provide a fake. */
export const AUTH_CLIENT_LOADER = new InjectionToken<() => Promise<AuthClientLike>>(
  "AUTH_CLIENT_LOADER",
  {
    providedIn: "root",
    factory: () => () => import("./auth-client").then((m) => m.createAuthClient()),
  },
);

export type AuthStatus = "unknown" | "signed-in" | "signed-out";

const NETWORK_ERROR = "Couldn't reach the server. Check your connection and try again.";
const RATE_LIMITED = "Too many attempts from your network; wait a minute.";

/**
 * The signed-in account (the shared Yehudar Development account), as signals. Quick code rooms
 * never need it; teams do.
 */
@Injectable({ providedIn: "root" })
export class AuthService {
  private readonly loadClient = inject(AUTH_CLIENT_LOADER);
  private client: Promise<AuthClientLike> | null = null;
  private loading: Promise<UserDto | null> | null = null;

  readonly user = signal<UserDto | null>(null);
  readonly status = signal<AuthStatus>("unknown");
  readonly signedIn = computed(() => this.status() === "signed-in");
  /** The last session check failed (offline, server error): `user` is null but may be wrong. */
  readonly checkFailed = signal(false);

  /** The current user, checked once per page load (later calls reuse the answer). */
  ready(): Promise<UserDto | null> {
    if (this.status() !== "unknown") return Promise.resolve(this.user());
    this.loading ??= this.refresh().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  /** Asks the server who is signed in. */
  async refresh(): Promise<UserDto | null> {
    try {
      const client = await this.getClient();
      const { user, error } = await client.getSession();
      if (error && error.status >= 500) throw error;
      this.checkFailed.set(false);
      // Only verified accounts count (the API's requireUser); every passwordless sign-in verifies
      this.setUser(
        user?.emailVerified ? { id: user.id, email: user.email, name: user.name } : null,
      );
    } catch {
      this.checkFailed.set(true);
      this.setUser(null);
    }
    return this.user();
  }

  /** The API answered 401: the session ended (expired, or signed out elsewhere). */
  markSignedOut(): void {
    this.setUser(null);
  }

  /**
   * Emails a sign-in link and a code. Remembers the address and `next` for the confirm page,
   * which the emailed link can't carry. Returns an error message, or null when sent.
   */
  async sendSignInEmail(
    email: string,
    next: string,
    headers?: Record<string, string>,
  ): Promise<string | null> {
    rememberPendingSignIn({ email, next });
    try {
      const client = await this.getClient();
      const error = await client.sendSignInEmail(email, headers);
      if (!error) return null;
      return error.status === 429 ? RATE_LIMITED : (error.message ?? "Couldn't send the email.");
    } catch {
      return NETWORK_ERROR;
    }
  }

  /** Signs in with the emailed 6-digit code. Returns an error message, or null when signed in. */
  async signInWithCode(email: string, code: string): Promise<string | null> {
    let error: AuthFailure | null;
    try {
      const client = await this.getClient();
      error = await client.signInWithCode(email, code);
    } catch {
      return NETWORK_ERROR;
    }
    if (error) return signInCodeErrorMessage(error);
    forgetPendingSignIn();
    await this.refresh();
    return null;
  }

  /** The confirm page's "Sign in": uses the emailed link's token. */
  async confirmLink(token: string): Promise<ConfirmLinkResult> {
    const result = await confirmSignInLink(token, PRODUCT_NAME);
    if (result.ok) await this.refresh();
    return result;
  }

  /** Returns an error message, or null once signed out. */
  async signOut(): Promise<string | null> {
    try {
      const client = await this.getClient();
      const error = await client.signOut();
      if (error) return error.message ?? "Couldn't sign you out. Try again.";
    } catch {
      return NETWORK_ERROR;
    }
    forgetPendingSignIn();
    this.setUser(null);
    return null;
  }

  /** Renames the account (every product shows this name). Returns an error message or null. */
  async updateName(raw: string): Promise<string | null> {
    const name = raw.trim().replace(/\s+/g, " ");
    if (!name) return "Enter a name.";
    if (name.length > ACCOUNT_NAME_MAX) return `Use at most ${ACCOUNT_NAME_MAX} characters.`;
    try {
      const client = await this.getClient();
      const error = await client.updateName(name);
      if (error) return error.message ?? "Couldn't save your name. Try again.";
    } catch {
      return NETWORK_ERROR;
    }
    const user = this.user();
    if (user) this.user.set({ ...user, name });
    return null;
  }

  private setUser(user: UserDto | null): void {
    this.user.set(user);
    this.status.set(user ? "signed-in" : "signed-out");
  }

  private getClient(): Promise<AuthClientLike> {
    this.client ??= this.loadClient().catch((err: unknown) => {
      this.client = null; // a failed chunk load can be retried
      throw err;
    });
    return this.client;
  }
}
