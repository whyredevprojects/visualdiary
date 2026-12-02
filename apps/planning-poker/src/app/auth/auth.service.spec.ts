import { TestBed } from "@angular/core/testing";
import { readPendingSignIn } from "@workspace/accounts/client/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANN,
  createFakeAuthClient,
  type FakeAuthClient,
  failure,
  jsonResponse,
  signIn,
  verified,
} from "../../testing/fake-auth";
import { AUTH_CLIENT_LOADER, AuthService } from "./auth.service";

let client: FakeAuthClient;
let loader: ReturnType<typeof vi.fn<() => Promise<FakeAuthClient>>>;
let auth: AuthService;

beforeEach(() => {
  localStorage.clear();
  client = createFakeAuthClient(verified());
  loader = vi.fn(async () => client);
  TestBed.configureTestingModule({
    providers: [{ provide: AUTH_CLIENT_LOADER, useValue: loader }],
  });
  auth = TestBed.inject(AuthService);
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
    expect(client.getSession).toHaveBeenCalledTimes(1);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("AUTH-03: no session is signed out", async () => {
    client.getSession.mockResolvedValue({ user: null, error: null });
    await expect(auth.ready()).resolves.toBeNull();
    expect(auth.status()).toBe("signed-out");
  });

  it("AUTH-04: an unverified account doesn't count (the API would refuse it)", async () => {
    client.getSession.mockResolvedValue({
      user: { ...verified(), emailVerified: false },
      error: null,
    });
    await expect(auth.ready()).resolves.toBeNull();
  });

  it("AUTH-05: a failed check is signed out, flagged, and retried on the next refresh", async () => {
    client.getSession.mockRejectedValueOnce(new TypeError("offline"));
    await expect(auth.ready()).resolves.toBeNull();
    expect(auth.checkFailed()).toBe(true);
    await expect(auth.refresh()).resolves.toEqual(ANN);
    expect(auth.checkFailed()).toBe(false);
  });

  it("AUTH-06: a client chunk that fails to load is retried", async () => {
    loader.mockRejectedValueOnce(new Error("chunk"));
    await auth.refresh();
    expect(auth.checkFailed()).toBe(true);
    await auth.refresh();
    expect(loader).toHaveBeenCalledTimes(2);
    expect(auth.user()).toEqual(ANN);
  });

  it("AUTH-07: markSignedOut clears the user", () => {
    signIn(auth);
    auth.markSignedOut();
    expect(auth.user()).toBeNull();
    expect(auth.status()).toBe("signed-out");
  });
});

describe("sign-in email and code", () => {
  it("AUTH-10: sends the email with the Turnstile headers and remembers the pending sign-in", async () => {
    const headers = { "X-Turnstile-Token": "tok" };
    await expect(auth.sendSignInEmail("ann@example.com", "/join/abc", headers)).resolves.toBeNull();
    expect(client.sendSignInEmail).toHaveBeenCalledWith("ann@example.com", headers);
    expect(readPendingSignIn()).toEqual({ email: "ann@example.com", next: "/join/abc" });
  });

  it("AUTH-11: email errors become messages", async () => {
    client.sendSignInEmail.mockResolvedValueOnce(failure(429));
    expect(await auth.sendSignInEmail("a@b.co", "/")).toMatch(/Too many attempts/);
    client.sendSignInEmail.mockResolvedValueOnce(failure(400, "x", "Use your work email"));
    expect(await auth.sendSignInEmail("a@b.co", "/")).toBe("Use your work email");
    client.sendSignInEmail.mockRejectedValueOnce(new TypeError("offline"));
    expect(await auth.sendSignInEmail("a@b.co", "/")).toMatch(/Couldn't reach the server/);
  });

  it("AUTH-12: a right code signs in and forgets the pending sign-in", async () => {
    await auth.sendSignInEmail("ann@example.com", "/");
    await expect(auth.signInWithCode("ann@example.com", "123456")).resolves.toBeNull();
    expect(client.signInWithCode).toHaveBeenCalledWith("ann@example.com", "123456");
    expect(auth.user()).toEqual(ANN);
    expect(readPendingSignIn()).toBeNull();
  });

  it("AUTH-13: a wrong code says so, in the shared wording", async () => {
    client.signInWithCode.mockResolvedValueOnce(failure(400, "INVALID_OTP"));
    expect(await auth.signInWithCode("a@b.co", "000000")).toBe(
      "That code isn't right, or it has expired.",
    );
    expect(client.getSession).not.toHaveBeenCalled();
  });

  it("AUTH-14: confirming a link posts the token, then loads the user", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(200, { email: "ann@example.com" }));
    await expect(auth.confirmLink("link-token")).resolves.toEqual({
      ok: true,
      email: "ann@example.com",
    });
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe("/api/auth/confirm-link");
    expect(init?.body).toBe(JSON.stringify({ token: "link-token" }));
    expect(auth.user()).toEqual(ANN);
  });

  it("AUTH-15: a used link fails without signing in", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(400, { error: { code: "link_used", message: "x" } }),
    );
    const result = await auth.confirmLink("old");
    expect(result.ok).toBe(false);
    expect(client.getSession).not.toHaveBeenCalled();
  });
});

describe("sign-out and name", () => {
  it("AUTH-20: signs out", async () => {
    signIn(auth);
    await expect(auth.signOut()).resolves.toBeNull();
    expect(auth.status()).toBe("signed-out");
  });

  it("AUTH-21: a failed sign-out keeps the user", async () => {
    signIn(auth);
    client.signOut.mockResolvedValueOnce(failure(500, undefined, "Nope"));
    await expect(auth.signOut()).resolves.toBe("Nope");
    expect(auth.user()).toEqual(ANN);
  });

  it("AUTH-22: renames with a tidied name and updates the user", async () => {
    signIn(auth);
    await expect(auth.updateName("  Ann   B  ")).resolves.toBeNull();
    expect(client.updateName).toHaveBeenCalledWith("Ann B");
    expect(auth.user()?.name).toBe("Ann B");
  });

  it("AUTH-23: blank or overlong names are refused before any request", async () => {
    signIn(auth);
    expect(await auth.updateName("   ")).toBe("Enter a name.");
    expect(await auth.updateName("x".repeat(81))).toMatch(/at most 80/);
    expect(client.updateName).not.toHaveBeenCalled();
  });

  it("AUTH-24: a refused rename keeps the old name", async () => {
    signIn(auth);
    client.updateName.mockResolvedValueOnce(
      failure(400, undefined, "Name must be 1–80 characters"),
    );
    expect(await auth.updateName("New")).toBe("Name must be 1–80 characters");
    expect(auth.user()?.name).toBe(ANN.name);
  });
});
