import { TestBed } from "@angular/core/testing";
import { AccountsRequestError } from "@workspace/accounts/client/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANN,
  createFakeAccounts,
  type FakeAccounts,
  jsonResponse,
  provideFakeAccounts,
  signIn,
} from "../../testing/fake-auth";
import { AuthService } from "./auth.service";

let accounts: FakeAccounts;
let auth: AuthService;

function setup(fake: FakeAccounts | null) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: fake ? [provideFakeAccounts(fake)] : [] });
  return TestBed.inject(AuthService);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  accounts = createFakeAccounts(ANN);
  auth = setup(accounts);
});

afterEach(() => vi.restoreAllMocks());

describe("session", () => {
  it("AUTH-01: starts unknown, then signed in with the session's user", async () => {
    expect(auth.status()).toBe("unknown");
    await expect(auth.ready()).resolves.toEqual(ANN);
    expect(auth.status()).toBe("signed-in");
    expect(auth.signedIn()).toBe(true);
    expect(auth.user()).toEqual(ANN);
  });

  it("AUTH-02: asks once; concurrent and later calls reuse the answer", async () => {
    await Promise.all([auth.ready(), auth.ready()]);
    await auth.ready();
    expect(accounts.fetchSession).toHaveBeenCalledTimes(1);
  });

  it("AUTH-03: no session is signed out", async () => {
    accounts.user = null;
    await expect(auth.ready()).resolves.toBeNull();
    expect(auth.status()).toBe("signed-out");
    expect(auth.checkFailed()).toBe(false);
  });

  it("AUTH-04: someone signed in in another Desk Drawer app is signed in here", async () => {
    accounts.user = null;
    await auth.ready();
    accounts.user = ANN; // signed in on the login page, from another app
    await expect(auth.refresh()).resolves.toEqual(ANN);
    expect(auth.signedIn()).toBe(true);
  });

  it("AUTH-05: a failed check is signed out, flagged, and retried on the next refresh", async () => {
    accounts.fetchSession.mockRejectedValueOnce(
      new AccountsRequestError(503, "accounts_unavailable", "Sign-in is unavailable"),
    );
    await expect(auth.ready()).resolves.toBeNull();
    expect(auth.checkFailed()).toBe(true);
    await expect(auth.refresh()).resolves.toEqual(ANN);
    expect(auth.checkFailed()).toBe(false);
  });

  it("AUTH-06: talks to this app's /api/auth/session (the real client)", async () => {
    auth = setup(null);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(200, { user: ANN }));
    await expect(auth.ready()).resolves.toEqual(ANN);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe("/api/auth/session");
  });

  it("AUTH-07: markSignedOut clears the user", () => {
    signIn(auth);
    auth.markSignedOut();
    expect(auth.user()).toBeNull();
    expect(auth.status()).toBe("signed-out");
  });
});

describe("switching accounts", () => {
  const BOB = { id: "user-bob", email: "bob@example.com", name: "Bob" };

  it("AUTH-10: the same person again keeps this browser's quick-room data", async () => {
    accounts.noteSignedInUser(ANN.id); // Ann was here before
    localStorage.setItem("pp-name", "Annie");
    await auth.ready();
    expect(localStorage.getItem("pp-name")).toBe("Annie");
    expect(auth.switchedUser()).toBe(false);
  });

  it("AUTH-11: another account clears the previous person's local data", async () => {
    accounts.noteSignedInUser(BOB.id); // Bob was here before
    localStorage.setItem("pp-name", "Bob");
    localStorage.setItem("pp-observer", "true");
    localStorage.setItem("pp-peer-id", "bob-peer");
    localStorage.setItem("unrelated", "kept");
    sessionStorage.setItem("pp-check-seen-ABC123", "{}");
    await auth.ready();
    expect(accounts.noteSignedInUser).toHaveBeenLastCalledWith(ANN.id);
    expect(auth.switchedUser()).toBe(true);
    expect(localStorage.getItem("pp-name")).toBeNull();
    expect(localStorage.getItem("pp-observer")).toBeNull();
    expect(localStorage.getItem("pp-peer-id")).toBeNull();
    expect(localStorage.getItem("unrelated")).toBe("kept");
    expect(sessionStorage.getItem("pp-check-seen-ABC123")).toBeNull();
  });

  it("AUTH-12: with the real client, the last user is remembered across page loads", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse(200, { user: BOB }));
    await setup(null).ready();
    localStorage.setItem("pp-name", "Bob");
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse(200, { user: ANN }));
    const next = setup(null);
    await next.ready();
    expect(next.switchedUser()).toBe(true);
    expect(localStorage.getItem("pp-name")).toBeNull();
  });

  it("AUTH-13: being signed out never clears anything", async () => {
    accounts.noteSignedInUser(BOB.id);
    accounts.user = null;
    localStorage.setItem("pp-name", "Bob");
    await auth.ready();
    expect(localStorage.getItem("pp-name")).toBe("Bob");
  });
});

describe("signing in", () => {
  it("AUTH-20: goes to the central login page, coming back to the given page", () => {
    auth.signIn("/join/abc");
    expect(accounts.goToLogin).toHaveBeenCalledWith("/join/abc");
  });

  it("AUTH-21: without a page, comes back to the current one", () => {
    auth.signIn();
    expect(accounts.goToLogin).toHaveBeenCalledWith(undefined);
  });
});

describe("sign-out and name", () => {
  it("AUTH-30: signs out", async () => {
    signIn(auth);
    await expect(auth.signOut()).resolves.toBeNull();
    expect(accounts.signOut).toHaveBeenCalled();
    expect(auth.status()).toBe("signed-out");
  });

  it("AUTH-31: a failed sign-out keeps the user and says why", async () => {
    signIn(auth);
    accounts.signOut.mockRejectedValueOnce(new AccountsRequestError(503, "x", "Nope"));
    await expect(auth.signOut()).resolves.toBe("Nope");
    expect(auth.user()).toEqual(ANN);
    accounts.signOut.mockRejectedValueOnce(new AccountsRequestError(0, null, "offline"));
    await expect(auth.signOut()).resolves.toMatch(/Couldn't reach the server/);
  });

  it("AUTH-32: renames with a tidied name and takes the user the server returns", async () => {
    signIn(auth);
    await expect(auth.updateName("  Ann   B  ")).resolves.toBeNull();
    expect(accounts.updateName).toHaveBeenCalledWith("Ann B");
    expect(auth.user()?.name).toBe("Ann B");
  });

  it("AUTH-33: blank or overlong names are refused before any request", async () => {
    signIn(auth);
    expect(await auth.updateName("   ")).toBe("Enter a name.");
    expect(await auth.updateName("x".repeat(81))).toMatch(/at most 80/);
    expect(accounts.updateName).not.toHaveBeenCalled();
  });

  it("AUTH-34: a refused rename keeps the old name", async () => {
    signIn(auth);
    accounts.updateName.mockRejectedValueOnce(
      new AccountsRequestError(400, "bad_request", "Name must be 1–80 characters"),
    );
    expect(await auth.updateName("New")).toBe("Name must be 1–80 characters");
    expect(auth.user()?.name).toBe(ANN.name);
  });

  it("AUTH-35: a rename after the session ended marks the user signed out", async () => {
    signIn(auth);
    accounts.user = null;
    expect(await auth.updateName("New")).toBe("Please sign in");
    expect(auth.status()).toBe("signed-out");
  });
});
