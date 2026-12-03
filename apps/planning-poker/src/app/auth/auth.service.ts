import { computed, Injectable, InjectionToken, inject, signal } from "@angular/core";
import {
  AccountsRequestError,
  fetchSession,
  forwardConfirmLink,
  goToLogin,
  noteSignedInUser,
  signOut,
  updateName,
} from "@workspace/accounts/client/core";
import type { UserDto } from "../shared/team-api";
import { clearLocalData } from "./local-data";

/** Account names: what the accounts service accepts (1–80 characters, trimmed). */
export const ACCOUNT_NAME_MAX = 80;

/**
 * The browser side of the central accounts service, as Planning Poker uses it: plain `fetch`
 * calls to this app's own `/api/auth/*` and navigations to the login page. Tests provide a fake
 * (`src/testing/fake-auth.ts`).
 */
export interface AccountsClient {
  fetchSession: typeof fetchSession;
  signOut: typeof signOut;
  updateName: typeof updateName;
  goToLogin: typeof goToLogin;
  forwardConfirmLink: typeof forwardConfirmLink;
  noteSignedInUser: typeof noteSignedInUser;
}

export const ACCOUNTS_CLIENT = new InjectionToken<AccountsClient>("ACCOUNTS_CLIENT", {
  providedIn: "root",
  factory: () => ({
    fetchSession,
    signOut,
    updateName,
    goToLogin,
    forwardConfirmLink,
    noteSignedInUser,
  }),
});

export type AuthStatus = "unknown" | "signed-in" | "signed-out";

const NETWORK_ERROR = "Couldn't reach the server. Check your connection and try again.";

function errorText(error: unknown, fallback: string): string {
  if (error instanceof AccountsRequestError)
    return error.status === 0 ? NETWORK_ERROR : error.message;
  return fallback;
}

/**
 * The signed-in Desk Drawer account, as signals. Quick code rooms never need it; teams do.
 * Signing in happens on the central login page (`signIn`); the session cookie is shared by
 * every Desk Drawer app, so someone signed in elsewhere is signed in here too.
 */
@Injectable({ providedIn: "root" })
export class AuthService {
  private readonly accounts = inject(ACCOUNTS_CLIENT);
  private loading: Promise<UserDto | null> | null = null;

  readonly user = signal<UserDto | null>(null);
  readonly status = signal<AuthStatus>("unknown");
  readonly signedIn = computed(() => this.status() === "signed-in");
  /** The last session check failed (offline, server error): `user` is null but may be wrong. */
  readonly checkFailed = signal(false);
  /**
   * A different account than last time signed in on this browser, so the previous person's
   * local data (quick-room name and so on) was cleared on this page load.
   */
  readonly switchedUser = signal(false);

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
      const user = await this.accounts.fetchSession();
      this.checkFailed.set(false);
      if (user && this.accounts.noteSignedInUser(user.id)) {
        clearLocalData();
        this.switchedUser.set(true);
      }
      this.setUser(user ? { id: user.id, email: user.email, name: user.name } : null);
    } catch {
      this.checkFailed.set(true);
      this.setUser(null);
    }
    return this.user();
  }

  /** The API answered 401: the session ended (expired, or signed out in another app). */
  markSignedOut(): void {
    this.setUser(null);
  }

  /**
   * Leaves for the central login page, coming back to `next` (a path in this app; the current
   * page by default) once signed in.
   */
  signIn(next?: string): void {
    this.accounts.goToLogin(next);
  }

  /** Signs out of every Desk Drawer app in this browser. Returns an error message, or null. */
  async signOut(): Promise<string | null> {
    try {
      await this.accounts.signOut();
    } catch (error) {
      return errorText(error, "Couldn't sign you out. Try again.");
    }
    this.setUser(null);
    return null;
  }

  /** Renames the account (every Desk Drawer app shows this name). Returns an error message or null. */
  async updateName(raw: string): Promise<string | null> {
    const name = raw.trim().replace(/\s+/g, " ");
    if (!name) return "Enter a name.";
    if (name.length > ACCOUNT_NAME_MAX) return `Use at most ${ACCOUNT_NAME_MAX} characters.`;
    let user: UserDto;
    try {
      const updated = await this.accounts.updateName(name);
      user = { id: updated.id, email: updated.email, name: updated.name };
    } catch (error) {
      if (error instanceof AccountsRequestError && error.status === 401) this.markSignedOut();
      return errorText(error, "Couldn't save your name. Try again.");
    }
    this.user.set(user);
    return null;
  }

  private setUser(user: UserDto | null): void {
    this.user.set(user);
    this.status.set(user ? "signed-in" : "signed-out");
  }
}
