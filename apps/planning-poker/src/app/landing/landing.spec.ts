import { TestBed } from "@angular/core/testing";
import { provideRouter, Router } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeAuthClient } from "../../testing/fake-auth";
import { AUTH_CLIENT_LOADER } from "../auth/auth.service";
import { LandingComponent } from "./landing";

let router: Router;

beforeEach(() => {
  localStorage.clear();
  const client = createFakeAuthClient();
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: AUTH_CLIENT_LOADER, useValue: async () => client }],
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
