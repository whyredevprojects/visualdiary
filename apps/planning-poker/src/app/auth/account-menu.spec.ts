import { TestBed } from "@angular/core/testing";
import { provideRouter, Router } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANN, createFakeAuthClient, type FakeAuthClient, signIn } from "../../testing/fake-auth";
import { AccountMenuComponent } from "./account-menu";
import { AUTH_CLIENT_LOADER, AuthService } from "./auth.service";

let client: FakeAuthClient;
let router: Router;

const select = (value: string) => ({ detail: { item: { value } } }) as unknown as Event;

beforeEach(() => {
  client = createFakeAuthClient();
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: AUTH_CLIENT_LOADER, useValue: async () => client }],
  });
  signIn(TestBed.inject(AuthService));
  router = TestBed.inject(Router);
  vi.spyOn(router, "navigateByUrl").mockResolvedValue(true);
});

afterEach(() => vi.restoreAllMocks());

const create = () => TestBed.runInInjectionContext(() => new AccountMenuComponent());

describe("AccountMenuComponent", () => {
  it("ACCT-01: Change your name opens the dialog with the current name", () => {
    const c = create();
    c.onSelect(select("name"));
    expect(c.editing()).toBe(true);
    expect(c.draft()).toBe(ANN.name);
  });

  it("ACCT-02: saving renames the account", async () => {
    const c = create();
    c.onSelect(select("name"));
    c.draft.set("Annie");
    await c.save();
    expect(client.updateName).toHaveBeenCalledWith("Annie");
    expect(c.editing()).toBe(false);
    expect(c.auth.user()?.name).toBe("Annie");
  });

  it("ACCT-03: an invalid name keeps the dialog open with the reason", async () => {
    const c = create();
    c.onSelect(select("name"));
    c.draft.set(" ");
    await c.save();
    expect(c.error()).toBe("Enter a name.");
    expect(c.editing()).toBe(true);
  });

  it("ACCT-04: sign out goes home", async () => {
    const c = create();
    c.onSelect(select("sign-out"));
    await vi.waitFor(() => expect(router.navigateByUrl).toHaveBeenCalledWith("/"));
    expect(c.auth.signedIn()).toBe(false);
  });

  it("ACCT-05: only the dialog's own hide event closes it", () => {
    const c = create();
    c.onSelect(select("name"));
    const dialog = {};
    c.onDialogHidden({ target: {}, currentTarget: dialog } as unknown as Event);
    expect(c.editing()).toBe(true);
    c.onDialogHidden({ target: dialog, currentTarget: dialog } as unknown as Event);
    expect(c.editing()).toBe(false);
  });
});
