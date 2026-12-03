import { TestBed } from "@angular/core/testing";
import { provideRouter, Router } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANN,
  createFakeAccounts,
  type FakeAccounts,
  provideFakeAccounts,
} from "../../testing/fake-auth";
import { LandingComponent } from "./landing";

let router: Router;
let accounts: FakeAccounts;

beforeEach(() => {
  localStorage.clear();
  accounts = createFakeAccounts();
  TestBed.configureTestingModule({
    providers: [provideRouter([]), provideFakeAccounts(accounts)],
  });
  router = TestBed.inject(Router);
  vi.spyOn(router, "navigate").mockResolvedValue(true);
});

afterEach(() => vi.restoreAllMocks());

const create = () => TestBed.runInInjectionContext(() => new LandingComponent());

// Only complete codes join: the Worker refuses any other room name, and the room would never connect.
describe("joining a quick room by code", () => {
  it("LAND-JOIN-01: a complete code joins, uppercased", () => {
    const c = create();
    c.name.set("Ann");
    c.roomCode.set(" abc123");
    expect(c.joinCode()).toBe("ABC123");
    c.joinSession();
    expect(router.navigate).toHaveBeenCalledWith(["/room", "ABC123"]);
    expect(localStorage.getItem("pp-name")).toBe("Ann");
  });

  it.each(["AB12C", "AB-12C", ""])("LAND-JOIN-02: %j doesn't join", (typed) => {
    const c = create();
    c.name.set("Ann");
    c.roomCode.set(typed);
    expect(c.joinCode()).toBeNull();
    c.joinSession();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("LAND-JOIN-03: a name is needed too", () => {
    const c = create();
    c.roomCode.set("ABC123");
    c.joinSession();
    expect(router.navigate).not.toHaveBeenCalled();
  });
});

describe("accounts on the landing page", () => {
  it("LAND-AUTH-01: Sign in for teams goes to the login page, back to the home page", () => {
    const c = create();
    c.auth.signIn("/");
    expect(accounts.goToLogin).toHaveBeenCalledWith("/");
  });

  it("LAND-AUTH-02: opening the page never sends anyone to log in", async () => {
    create();
    await vi.waitFor(() => expect(accounts.fetchSession).toHaveBeenCalled());
    expect(accounts.goToLogin).not.toHaveBeenCalled();
  });

  it("LAND-AUTH-03: a signed-in visitor without a saved name gets their account's", async () => {
    accounts.user = ANN;
    const c = create();
    await vi.waitFor(() => expect(c.name()).toBe(ANN.name));
  });

  it("LAND-AUTH-04: a saved name is kept for the same account", async () => {
    accounts.noteSignedInUser(ANN.id);
    accounts.user = ANN;
    localStorage.setItem("pp-name", "Annie");
    const c = create();
    await c.auth.ready();
    expect(c.name()).toBe("Annie");
  });

  it("LAND-AUTH-05: another account's saved name is replaced by this account's", async () => {
    accounts.noteSignedInUser("user-bob");
    accounts.user = ANN;
    localStorage.setItem("pp-name", "Bob");
    const c = create();
    expect(c.name()).toBe("Bob");
    await vi.waitFor(() => expect(c.name()).toBe(ANN.name));
    expect(localStorage.getItem("pp-name")).toBeNull();
  });
});
