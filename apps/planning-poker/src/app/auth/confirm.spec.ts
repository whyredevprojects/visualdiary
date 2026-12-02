import { TestBed } from "@angular/core/testing";
import { provideRouter, Router } from "@angular/router";
import { forgetLinkToken, rememberPendingSignIn } from "@workspace/accounts/client/core";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import {
  createFakeAuthClient,
  type FakeAuthClient,
  failure,
  jsonResponse,
  verified,
} from "../../testing/fake-auth";
import { AUTH_CLIENT_LOADER } from "./auth.service";
import { ConfirmComponent } from "./confirm";

let client: FakeAuthClient;
let navigate: MockInstance<Router["navigateByUrl"]>;
let fetchSpy: MockInstance<typeof fetch>;

function setup(hash: string) {
  history.replaceState(null, "", `/auth/confirm${hash}`);
  client = createFakeAuthClient(verified());
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: AUTH_CLIENT_LOADER, useValue: async () => client }],
  });
  navigate = vi.spyOn(TestBed.inject(Router), "navigateByUrl").mockResolvedValue(true);
  return TestBed.runInInjectionContext(() => new ConfirmComponent());
}

beforeEach(() => {
  localStorage.clear();
  forgetLinkToken();
  fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(jsonResponse(200, { email: "ann@example.com" }));
});

afterEach(() => {
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});

describe("ConfirmComponent", () => {
  it("CONFIRM-01: loading the page strips the token and makes no request", () => {
    const c = setup("#token=abc");
    expect(location.hash).toBe("");
    expect(location.pathname).toBe("/auth/confirm");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(c.showCode()).toBe(false);
  });

  it("CONFIRM-02: Sign in uses the token, then goes where the sign-in page said", async () => {
    rememberPendingSignIn({ email: "ann@example.com", next: "/join/xyz" });
    const c = setup("#token=abc");
    await c.confirm();
    expect(fetchSpy.mock.calls[0]?.[0]).toBe("/api/auth/confirm-link");
    expect(navigate).toHaveBeenCalledWith("/join/xyz", { replaceUrl: true });
  });

  it("CONFIRM-03: another account's link (login CSRF) asks before going on", async () => {
    rememberPendingSignIn({ email: "bob@example.com", next: "/" });
    const c = setup("#token=abc");
    await c.confirm();
    expect(c.unexpected()).toBe("ann@example.com");
    expect(navigate).not.toHaveBeenCalled();
    await c.signOut();
    expect(client.signOut).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith("/sign-in", { replaceUrl: true });
  });

  it("CONFIRM-04: a used link offers the code instead", async () => {
    fetchSpy.mockResolvedValue(jsonResponse(400, { error: { code: "link_used", message: "x" } }));
    rememberPendingSignIn({ email: "ann@example.com", next: "/" });
    const c = setup("#token=abc");
    await c.confirm();
    expect(c.showCode()).toBe(true);
    expect(c.failure()).toBe("This link has already been used or has expired.");
    expect(c.email()).toBe("ann@example.com");
  });

  it("CONFIRM-05: without a token, the code form signs in", async () => {
    const c = setup("");
    expect(c.showCode()).toBe(true);
    c.email.set("ann@example.com");
    c.code.set("654321");
    await c.onSubmitCode();
    expect(client.signInWithCode).toHaveBeenCalledWith("ann@example.com", "654321");
    expect(navigate).toHaveBeenCalledWith("/", { replaceUrl: true });
  });

  it("CONFIRM-06: code form errors", async () => {
    const c = setup("");
    c.email.set("nope");
    await c.onSubmitCode();
    expect(c.codeError()).toBe("Enter a valid email address");
    c.email.set("ann@example.com");
    c.code.set("12");
    await c.onSubmitCode();
    expect(c.codeError()).toBe("Enter the 6-digit code from the email");
    client.signInWithCode.mockResolvedValueOnce(failure(400, "OTP_EXPIRED"));
    c.code.set("123456");
    await c.onSubmitCode();
    expect(c.codeError()).toMatch(/can't be used any more/);
  });
});
