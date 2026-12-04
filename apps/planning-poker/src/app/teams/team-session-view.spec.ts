import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANN,
  createFakeAccounts,
  type FakeAccounts,
  provideFakeAccounts,
  signIn,
} from "../../testing/fake-auth";
import { createRoomServiceStub, type RoomServiceStub } from "../../testing/room-service-stub";
import {
  createTeamApiStub,
  notFound,
  SESSION_ID,
  sessionDetail,
  TEAM_ID,
  type TeamApiStub,
} from "../../testing/team-api-stub";
import { AuthService } from "../auth/auth.service";
import { RoomService } from "../services/room.service";
import { ApiError, TeamApiService } from "../services/team-api.service";
import { TeamSessionViewComponent } from "./team-session-view";

let api: TeamApiStub;
let room: RoomServiceStub;
let router: Router;
let accounts: FakeAccounts;

async function setup(): Promise<TeamSessionViewComponent> {
  const c = TestBed.runInInjectionContext(() => new TeamSessionViewComponent());
  TestBed.tick();
  await c.load();
  return c;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  api = createTeamApiStub();
  room = createRoomServiceStub();
  accounts = createFakeAccounts();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: TeamApiService, useValue: api },
      { provide: RoomService, useValue: room },
      provideFakeAccounts(accounts),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: { paramMap: convertToParamMap({ teamId: TEAM_ID, sessionId: SESSION_ID }) },
        },
      },
    ],
  });
  signIn(TestBed.inject(AuthService));
  router = TestBed.inject(Router);
  vi.spyOn(router, "navigate").mockResolvedValue(true);
});

afterEach(() => vi.restoreAllMocks());

describe("TeamSessionViewComponent", () => {
  it("TROOM-01: an open session connects to its room with the account's name", async () => {
    api.session.mockResolvedValue(sessionDetail());
    const c = await setup();
    expect(api.session).toHaveBeenCalledWith(TEAM_ID, SESSION_ID);
    expect(c.state()).toBe("open");
    expect(room.connectTo).toHaveBeenCalledWith(`t-${SESSION_ID}`, ANN.name);
  });

  it("TROOM-02: a closed session doesn't connect and says so", async () => {
    api.session.mockResolvedValue(sessionDetail({ closedAt: 50, closedByName: "Bob" }));
    const c = await setup();
    expect(c.state()).toBe("closed");
    expect(c.title()).toBe("This session was closed");
    expect(c.closedBy()).toMatch(/^ by Bob on /);
    expect(room.connectTo).not.toHaveBeenCalled();
  });

  it("TROOM-03: not a member, or no such session", async () => {
    api.session.mockRejectedValue(notFound());
    const c = await setup();
    expect(c.state()).toBe("not-found");
  });

  it("TROOM-04: other failures can be retried", async () => {
    api.session.mockRejectedValueOnce(new ApiError(0, "network", "Offline"));
    const c = await setup();
    expect(c.state()).toBe("error");
    expect(c.loadError()).toBe("Offline");
    api.session.mockResolvedValue(sessionDetail());
    await c.load();
    expect(c.state()).toBe("open");
  });

  it("TROOM-05: the server closing the session shows the closed page", async () => {
    api.session.mockResolvedValue(sessionDetail());
    const c = await setup();
    api.session.mockResolvedValue(sessionDetail({ closedAt: 60 }));
    room.ended.set("closed");
    TestBed.tick();
    await flush();
    expect(c.state()).toBe("closed");
    expect(room.disconnect).toHaveBeenCalled();
  });

  it("TROOM-06: closed even when the details can't be fetched", async () => {
    api.session.mockResolvedValue(sessionDetail());
    const c = await setup();
    api.session.mockRejectedValue(new ApiError(0, "network", "Offline"));
    room.ended.set("closed");
    TestBed.tick();
    await flush();
    expect(c.state()).toBe("closed");
  });

  it("TROOM-07: removed from the team", async () => {
    api.session.mockResolvedValue(sessionDetail());
    const c = await setup();
    room.ended.set("removed");
    TestBed.tick();
    expect(c.state()).toBe("removed");
    expect(c.title()).toBe("You left this team");
  });

  it("TROOM-08: refused upgrades make the page ask the API why", async () => {
    api.session.mockResolvedValue(sessionDetail());
    const c = await setup();
    api.session.mockRejectedValue(notFound());
    room.failedAttempts.set(1);
    TestBed.tick();
    expect(api.session).toHaveBeenCalledTimes(1);
    room.failedAttempts.set(2);
    TestBed.tick();
    await flush();
    expect(api.session).toHaveBeenCalledTimes(2);
    expect(c.state()).toBe("not-found");
  });

  it("TROOM-09: a signed-out user is sent to the login page and back", async () => {
    api.session.mockResolvedValue(sessionDetail());
    const c = await setup();
    TestBed.inject(AuthService).markSignedOut();
    api.session.mockRejectedValue(new ApiError(401, "unauthorized", "Sign in"));
    room.failedAttempts.set(2);
    TestBed.tick();
    await flush();
    expect(accounts.goToLogin).toHaveBeenCalledWith(router.url);
    expect(c.state()).toBe("open");
  });

  it("TROOM-10: closing from the room, then reopening", async () => {
    api.session.mockResolvedValue(sessionDetail());
    const c = await setup();
    api.closeSession.mockResolvedValue(sessionDetail({ closedAt: 70 }));
    await c.closeSession();
    expect(api.closeSession).toHaveBeenCalledWith(TEAM_ID, SESSION_ID);
    expect(c.state()).toBe("closed");
    api.reopenSession.mockResolvedValue(sessionDetail());
    await c.reopen();
    expect(c.state()).toBe("open");
    expect(room.connectTo).toHaveBeenCalledTimes(2);
  });

  it("TROOM-11: leaving the page disconnects", async () => {
    api.session.mockResolvedValue(sessionDetail());
    const c = await setup();
    c.ngOnDestroy();
    expect(room.disconnect).toHaveBeenCalled();
  });
});
