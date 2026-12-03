import { TestBed } from "@angular/core/testing";
import {
  type ActivatedRouteSnapshot,
  convertToParamMap,
  type RouterStateSnapshot,
} from "@angular/router";
import { AccountsRequestError } from "@workspace/accounts/client/core";
import { beforeEach, describe, expect, it } from "vitest";
import {
  ANN,
  createFakeAccounts,
  type FakeAccounts,
  provideFakeAccounts,
} from "../../testing/fake-auth";
import { confirmRedirect, signedInGuard, signInRedirect } from "./auth.guard";

let accounts: FakeAccounts;

function configure(fake: FakeAccounts) {
  accounts = fake;
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [provideFakeAccounts(fake)] });
}

const guard = (url: string) =>
  TestBed.runInInjectionContext(() =>
    signedInGuard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot),
  );

const withQuery = (query: Record<string, string>) =>
  ({ queryParamMap: convertToParamMap(query) }) as ActivatedRouteSnapshot;

describe("signedInGuard", () => {
  beforeEach(() => localStorage.clear());

  it("GUARD-01: lets a signed-in user through", async () => {
    configure(createFakeAccounts(ANN));
    await expect(guard("/team/t1")).resolves.toBe(true);
    expect(accounts.goToLogin).not.toHaveBeenCalled();
  });

  it("GUARD-02: sends anyone else to the login page, coming back afterwards", async () => {
    configure(createFakeAccounts(null));
    await expect(guard("/join/abc")).resolves.toBe(false);
    expect(accounts.goToLogin).toHaveBeenCalledWith("/join/abc");
  });

  it("GUARD-03: lets the page open (and show its error) when the session can't be checked", async () => {
    configure(createFakeAccounts(ANN));
    accounts.fetchSession.mockRejectedValueOnce(
      new AccountsRequestError(503, "accounts_unavailable", "Sign-in is unavailable"),
    );
    await expect(guard("/team/t1")).resolves.toBe(true);
    expect(accounts.goToLogin).not.toHaveBeenCalled();
  });
});

describe("old sign-in paths", () => {
  beforeEach(() => configure(createFakeAccounts(null)));

  it("GUARD-10: /sign-in goes to the login page with its next", () => {
    const result = TestBed.runInInjectionContext(() =>
      signInRedirect(withQuery({ next: "/join/abc" })),
    );
    expect(result).toBe(false);
    expect(accounts.goToLogin).toHaveBeenCalledWith("/join/abc");
  });

  it.each([["https://evil.example/x"], ["//evil.example"], ["/\\evil.example"]])(
    "GUARD-11: a foreign next (%j) becomes the home page",
    (next) => {
      TestBed.runInInjectionContext(() => signInRedirect(withQuery({ next })));
      expect(accounts.goToLogin).toHaveBeenCalledWith("/");
    },
  );

  it("GUARD-12: /sign-in without next comes back home", () => {
    TestBed.runInInjectionContext(() => signInRedirect(withQuery({})));
    expect(accounts.goToLogin).toHaveBeenCalledWith("/");
  });

  it("GUARD-13: /auth/confirm forwards the emailed link to the central confirm page", () => {
    expect(TestBed.runInInjectionContext(() => confirmRedirect())).toBe(false);
    expect(accounts.forwardConfirmLink).toHaveBeenCalled();
  });
});
