import { TestBed } from "@angular/core/testing";
import {
  type ActivatedRouteSnapshot,
  provideRouter,
  Router,
  type RouterStateSnapshot,
} from "@angular/router";
import { beforeEach, describe, expect, it } from "vitest";
import { createFakeAuthClient, verified } from "../../testing/fake-auth";
import { signedInGuard } from "./auth.guard";
import { AUTH_CLIENT_LOADER } from "./auth.service";

function run(user: ReturnType<typeof verified> | null, url: string) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AUTH_CLIENT_LOADER, useValue: async () => createFakeAuthClient(user) },
    ],
  });
  return TestBed.runInInjectionContext(() =>
    signedInGuard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot),
  );
}

describe("signedInGuard", () => {
  beforeEach(() => TestBed.resetTestingModule());

  it("GUARD-01: lets a signed-in user through", async () => {
    await expect(run(verified(), "/team/t1")).resolves.toBe(true);
  });

  it("GUARD-02: sends anyone else to sign in, coming back afterwards", async () => {
    const result = await run(null, "/join/abc");
    expect(result).not.toBe(true);
    expect(TestBed.inject(Router).serializeUrl(result as never)).toBe(
      "/sign-in?next=%2Fjoin%2Fabc",
    );
  });
});
