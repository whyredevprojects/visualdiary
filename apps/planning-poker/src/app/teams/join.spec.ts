import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeAuthClient, signIn } from "../../testing/fake-auth";
import {
  createTeamApiStub,
  notFound,
  TEAM_ID,
  type TeamApiStub,
} from "../../testing/team-api-stub";
import { AUTH_CLIENT_LOADER, AuthService } from "../auth/auth.service";
import { TeamApiService } from "../services/team-api.service";
import { JoinTeamComponent } from "./join";

let api: TeamApiStub;
let router: Router;
const preview = { teamId: TEAM_ID, teamName: "Platform", memberCount: 3, alreadyMember: false };

async function setup(): Promise<JoinTeamComponent> {
  const c = TestBed.runInInjectionContext(() => new JoinTeamComponent());
  await c.load();
  return c;
}

beforeEach(() => {
  api = createTeamApiStub();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: TeamApiService, useValue: api },
      { provide: AUTH_CLIENT_LOADER, useValue: async () => createFakeAuthClient() },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: convertToParamMap({ token: "tok-123" }) } },
      },
    ],
  });
  signIn(TestBed.inject(AuthService));
  router = TestBed.inject(Router);
  vi.spyOn(router, "navigate").mockResolvedValue(true);
});

afterEach(() => vi.restoreAllMocks());

describe("JoinTeamComponent", () => {
  it("JOIN-01: opening the link only previews", async () => {
    api.previewInvite.mockResolvedValue(preview);
    const c = await setup();
    expect(api.previewInvite).toHaveBeenCalledWith("tok-123");
    expect(api.acceptInvite).not.toHaveBeenCalled();
    expect(c.preview()).toEqual(preview);
  });

  it("JOIN-02: Join team joins and opens the team", async () => {
    api.previewInvite.mockResolvedValue(preview);
    api.acceptInvite.mockResolvedValue({ teamId: TEAM_ID, joined: true });
    const c = await setup();
    await c.join();
    expect(api.acceptInvite).toHaveBeenCalledWith("tok-123");
    expect(router.navigate).toHaveBeenCalledWith(["/team", TEAM_ID], { replaceUrl: true });
  });

  it("JOIN-03: an old or bad link says so", async () => {
    api.previewInvite.mockRejectedValue(notFound());
    const c = await setup();
    expect(c.invalid()).toBe(true);
  });

  it("JOIN-04: a link replaced between preview and join", async () => {
    api.previewInvite.mockResolvedValue(preview);
    api.acceptInvite.mockRejectedValue(notFound());
    const c = await setup();
    await c.join();
    expect(c.invalid()).toBe(true);
    expect(c.joining()).toBe(false);
  });
});
