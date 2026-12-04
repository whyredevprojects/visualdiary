import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { provideFakeAccounts, signIn } from "../../testing/fake-auth";
import {
  createTeamApiStub,
  notFound,
  ROOM_ID,
  SESSION_ID,
  sessionDetail,
  TEAM_ID,
  type TeamApiStub,
} from "../../testing/team-api-stub";
import { AuthService } from "../auth/auth.service";
import { ApiError, TeamApiService } from "../services/team-api.service";
import { SessionRedirectComponent } from "./session-redirect";

let api: TeamApiStub;
let router: Router;

beforeEach(() => {
  api = createTeamApiStub();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: TeamApiService, useValue: api },
      provideFakeAccounts(),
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

const create = () => TestBed.runInInjectionContext(() => new SessionRedirectComponent());

describe("SessionRedirectComponent", () => {
  it("REDIR-01: a live session goes to its room", async () => {
    api.session.mockResolvedValue(sessionDetail());
    await create().go();
    expect(api.session).toHaveBeenCalledWith(TEAM_ID, SESSION_ID);
    expect(router.navigate).toHaveBeenCalledWith(["/team", TEAM_ID, "room", ROOM_ID], {
      replaceUrl: true,
    });
  });

  it("REDIR-02: an ended session goes to its room's history row", async () => {
    api.session.mockResolvedValue(sessionDetail({ closedAt: 50 }));
    await create().go();
    expect(router.navigate).toHaveBeenCalledWith(["/team", TEAM_ID, "room", ROOM_ID], {
      replaceUrl: true,
      queryParams: { session: SESSION_ID },
    });
  });

  it("REDIR-03: a deleted session says so", async () => {
    api.session.mockRejectedValue(notFound());
    const c = create();
    await c.go();
    expect(c.state()).toBe("not-found");
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("REDIR-04: other failures can be retried", async () => {
    api.session.mockRejectedValue(new ApiError(0, "network", "Offline"));
    const c = create();
    await c.go();
    expect(c.state()).toBe("error");
    expect(c.error()).toBe("Offline");
  });
});
