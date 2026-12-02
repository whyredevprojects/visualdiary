import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import {
  createFakeAuthClient,
  type FakeAuthClient,
  failure,
  verified,
} from "../../testing/fake-auth";
import { AUTH_CLIENT_LOADER } from "./auth.service";
import { SignInComponent } from "./sign-in";

let client: FakeAuthClient;
let navigate: MockInstance<Router["navigateByUrl"]>;

function setup(next: string | null = null, user: ReturnType<typeof verified> | null = null) {
  client = createFakeAuthClient(user);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AUTH_CLIENT_LOADER, useValue: async () => client },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { queryParamMap: convertToParamMap(next ? { next } : {}) } },
      },
    ],
  });
  navigate = vi.spyOn(TestBed.inject(Router), "navigateByUrl").mockResolvedValue(true);
  return TestBed.runInInjectionContext(() => new SignInComponent());
}

const codeEvent = (value: string) => ({ target: { value } }) as unknown as Event;
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("SignInComponent", () => {
  it("SIGNIN-01: next is same-origin only", () => {
    expect(setup("https://evil.example/x").next).toBe("/");
    TestBed.resetTestingModule();
    const c = setup("/join/abc");
    expect(c.next).toBe("/join/abc");
    expect(c.joining()).toBe(true);
  });

  it("SIGNIN-02: an invalid address is refused without a request", async () => {
    const c = setup();
    c.email.set("not-an-email");
    await c.onSubmitEmail();
    expect(c.emailError()).toBe("Enter a valid email address");
    expect(client.sendSignInEmail).not.toHaveBeenCalled();
  });

  it("SIGNIN-03: sends the email (address tidied) and shows the code step", async () => {
    const c = setup("/team/t1");
    c.email.set("  Ann@Example.com ");
    await c.onSubmitEmail();
    expect(client.sendSignInEmail).toHaveBeenCalledWith("ann@example.com", undefined);
    expect(c.sentTo()).toBe("ann@example.com");
  });

  it("SIGNIN-04: a refused send stays on the email step with the reason", async () => {
    const c = setup();
    client.sendSignInEmail.mockResolvedValueOnce(failure(429));
    c.email.set("ann@example.com");
    await c.onSubmitEmail();
    expect(c.sentTo()).toBeNull();
    expect(c.formError()).toMatch(/Too many attempts/);
  });

  it("SIGNIN-05: six digits sign in straight away, then go to next", async () => {
    const c = setup("/team/t1");
    c.email.set("ann@example.com");
    await c.onSubmitEmail();
    c.onCodeInput(codeEvent("12 34 56"));
    expect(c.code()).toBe("123456");
    await flush();
    expect(client.signInWithCode).toHaveBeenCalledWith("ann@example.com", "123456");
    expect(navigate).toHaveBeenCalledWith("/team/t1", { replaceUrl: true });
  });

  it("SIGNIN-06: a short code is refused without spending an attempt", async () => {
    const c = setup();
    c.email.set("ann@example.com");
    await c.onSubmitEmail();
    c.code.set("123");
    c.onSubmitCode();
    await flush();
    expect(c.codeError()).toBe("Enter the 6-digit code from the email");
    expect(client.signInWithCode).not.toHaveBeenCalled();
  });

  it("SIGNIN-07: one attempt at a time; a wrong code says so", async () => {
    const c = setup();
    c.email.set("ann@example.com");
    await c.onSubmitEmail();
    client.signInWithCode.mockResolvedValueOnce(failure(400, "INVALID_OTP"));
    const first = c.verify("111111");
    const second = c.verify("111111");
    await Promise.all([first, second]);
    expect(client.signInWithCode).toHaveBeenCalledTimes(1);
    expect(c.codeError()).toBe("That code isn't right, or it has expired.");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("SIGNIN-08: resend and use a different email", async () => {
    const c = setup();
    c.email.set("ann@example.com");
    await c.onSubmitEmail();
    c.code.set("12");
    await c.resend();
    expect(client.sendSignInEmail).toHaveBeenCalledTimes(2);
    expect(c.resent()).toBe(true);
    expect(c.code()).toBe("");
    c.useDifferentEmail();
    expect(c.sentTo()).toBeNull();
  });

  it("SIGNIN-09: already signed in goes straight to next", async () => {
    setup("/team/t1", verified());
    await flush();
    expect(navigate).toHaveBeenCalledWith("/team/t1", { replaceUrl: true });
  });
});
