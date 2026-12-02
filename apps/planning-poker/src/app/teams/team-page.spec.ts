import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANN, createFakeAuthClient, signIn } from "../../testing/fake-auth";
import {
  createTeamApiStub,
  member,
  notFound,
  TEAM_ID,
  type TeamApiStub,
  teamDetail,
  teamSession,
} from "../../testing/team-api-stub";
import { AUTH_CLIENT_LOADER, AuthService } from "../auth/auth.service";
import { ApiError, TeamApiService } from "../services/team-api.service";
import { rememberInvite } from "./invite-links";
import { TeamPageComponent } from "./team-page";

let api: TeamApiStub;
let router: Router;

const BOB = member({ userId: "user-bob", name: "Bob", email: "bob@example.com", role: "member" });

async function setup(detail = teamDetail()): Promise<TeamPageComponent> {
  api.team.mockResolvedValue(detail);
  const c = TestBed.runInInjectionContext(() => new TeamPageComponent());
  await c.load();
  return c;
}

beforeEach(() => {
  localStorage.clear();
  api = createTeamApiStub();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: TeamApiService, useValue: api },
      { provide: AUTH_CLIENT_LOADER, useValue: async () => createFakeAuthClient() },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: convertToParamMap({ teamId: TEAM_ID }) } },
      },
    ],
  });
  signIn(TestBed.inject(AuthService));
  router = TestBed.inject(Router);
  vi.spyOn(router, "navigate").mockResolvedValue(true);
  vi.spyOn(router, "navigateByUrl").mockResolvedValue(true);
});

afterEach(() => vi.restoreAllMocks());

describe("loading", () => {
  it("TEAM-01: shows the team", async () => {
    const c = await setup();
    expect(api.team).toHaveBeenCalledWith(TEAM_ID);
    expect(c.team()?.name).toBe("Platform");
    expect(c.isOwner()).toBe(true);
    expect(c.me()).toBe(ANN.id);
  });

  it("TEAM-02: a team you're not in is not found", async () => {
    api.team.mockRejectedValue(notFound());
    const c = TestBed.runInInjectionContext(() => new TeamPageComponent());
    await c.load();
    expect(c.notFound()).toBe(true);
    expect(c.team()).toBeNull();
  });
});

describe("invite link", () => {
  it("TEAM-10: the owner sees the link this device created", async () => {
    rememberInvite(TEAM_ID, { token: "tok", path: "/join/tok", createdAt: 5 });
    const c = await setup();
    expect(c.inviteUrl()).toBe(`${location.origin}/join/tok`);
  });

  it("TEAM-11: a link created elsewhere isn't known here", async () => {
    rememberInvite(TEAM_ID, { token: "old", path: "/join/old", createdAt: 1 });
    const c = await setup();
    expect(c.inviteUrl()).toBeNull();
  });

  it("TEAM-12: members never see a stored link", async () => {
    rememberInvite(TEAM_ID, { token: "tok", path: "/join/tok", createdAt: 5 });
    const c = await setup(teamDetail({ role: "member" }));
    expect(c.inviteUrl()).toBeNull();
  });

  it("TEAM-13: regenerating asks first, then shows and keeps the new link", async () => {
    api.regenerateInvite.mockResolvedValue({ token: "new", path: "/join/new", createdAt: 9 });
    const c = await setup();
    c.confirmRegenerate();
    expect(c.pending()?.confirmLabel).toBe("Create new link");
    await c.runPending();
    expect(api.regenerateInvite).toHaveBeenCalledWith(TEAM_ID);
    expect(c.inviteUrl()).toBe(`${location.origin}/join/new`);
    expect(c.team()?.invite).toEqual({ createdAt: 9 });
  });

  it("TEAM-14: with no link yet, creating one doesn't ask", async () => {
    api.regenerateInvite.mockResolvedValue({ token: "new", path: "/join/new", createdAt: 9 });
    const c = await setup(teamDetail({ invite: null }));
    c.confirmRegenerate();
    await vi.waitFor(() => expect(api.regenerateInvite).toHaveBeenCalled());
    expect(c.pending()).toBeNull();
  });
});

describe("sessions", () => {
  it("TEAM-20: starting a session opens its room", async () => {
    const c = await setup();
    api.createSession.mockResolvedValue({
      team: { id: TEAM_ID, name: "Platform" },
      role: "owner",
      session: teamSession(),
    });
    c.sessionName.set("  Sprint 42 refinement ");
    await c.startSession();
    expect(api.createSession).toHaveBeenCalledWith(TEAM_ID, "Sprint 42 refinement");
    expect(router.navigate).toHaveBeenCalledWith(["/team", TEAM_ID, "session", teamSession().id]);
  });

  it("TEAM-21: closing asks first, then reloads", async () => {
    const s = teamSession();
    const c = await setup(teamDetail({ openSessions: [s] }));
    api.closeSession.mockResolvedValue({
      team: { id: TEAM_ID, name: "P" },
      role: "owner",
      session: s,
    });
    c.confirmClose(s);
    expect(api.closeSession).not.toHaveBeenCalled();
    await c.runPending();
    expect(api.closeSession).toHaveBeenCalledWith(TEAM_ID, s.id);
    expect(api.team).toHaveBeenCalledTimes(2);
  });

  it("TEAM-22: reopen", async () => {
    const s = teamSession({ closedAt: 20 });
    const c = await setup(teamDetail({ closedSessions: [s] }));
    api.reopenSession.mockResolvedValue({
      team: { id: TEAM_ID, name: "P" },
      role: "owner",
      session: s,
    });
    await c.reopen(s);
    expect(api.reopenSession).toHaveBeenCalledWith(TEAM_ID, s.id);
  });

  it("TEAM-23: failures show the API's message", async () => {
    const s = teamSession({ closedAt: 20 });
    const c = await setup();
    api.reopenSession.mockRejectedValue(new ApiError(500, "internal", "Something went wrong"));
    await c.reopen(s);
    expect(c.actionError()).toBe("Something went wrong");
    expect(c.busy()).toBeNull();
  });
});

describe("members", () => {
  it("TEAM-30: the owner can't leave while others remain", async () => {
    const c = await setup(teamDetail({ members: [member(), BOB] }));
    expect(c.ownerMustHandOver()).toBe(true);
    c.confirmLeave();
    expect(c.pending()).toBeNull();
  });

  it("TEAM-31: the last member leaving is told the team goes too", async () => {
    api.leaveTeam.mockResolvedValue(undefined);
    const c = await setup();
    c.confirmLeave();
    expect(c.pending()?.title).toBe("Leave and delete the team?");
    await c.runPending();
    expect(api.leaveTeam).toHaveBeenCalledWith(TEAM_ID);
    expect(router.navigateByUrl).toHaveBeenCalledWith("/");
  });

  it("TEAM-32: a member leaves", async () => {
    api.leaveTeam.mockResolvedValue(undefined);
    const c = await setup(
      teamDetail({
        role: "member",
        members: [member({ ...BOB, role: "owner" }), member({ role: "member" })],
      }),
    );
    expect(c.ownerMustHandOver()).toBe(false);
    c.confirmLeave();
    expect(c.pending()?.confirmLabel).toBe("Leave team");
  });

  it("TEAM-33: remove and make owner", async () => {
    const c = await setup(teamDetail({ members: [member(), BOB] }));
    api.removeMember.mockResolvedValue(undefined);
    c.confirmRemove(BOB);
    await c.runPending();
    expect(api.removeMember).toHaveBeenCalledWith(TEAM_ID, BOB.userId);

    rememberInvite(TEAM_ID, { token: "tok", path: "/join/tok", createdAt: 5 });
    api.makeOwner.mockResolvedValue(
      teamDetail({
        role: "member",
        members: [member({ role: "member" }), { ...BOB, role: "owner" }],
      }),
    );
    c.confirmMakeOwner(BOB);
    await c.runPending();
    expect(api.makeOwner).toHaveBeenCalledWith(TEAM_ID, BOB.userId);
    expect(c.isOwner()).toBe(false);
    expect(localStorage.getItem(`pp-invite-${TEAM_ID}`)).toBeNull();
  });

  it("TEAM-34: rename and delete", async () => {
    const c = await setup();
    api.renameTeam.mockResolvedValue(teamDetail({ name: "Core" }));
    c.startRename();
    expect(c.renameDraft()).toBe("Platform");
    c.renameDraft.set("Core");
    await c.rename();
    expect(api.renameTeam).toHaveBeenCalledWith(TEAM_ID, "Core");
    expect(c.team()?.name).toBe("Core");
    expect(c.renaming()).toBe(false);

    api.deleteTeam.mockResolvedValue(undefined);
    c.confirmDelete();
    await c.runPending();
    expect(api.deleteTeam).toHaveBeenCalledWith(TEAM_ID);
    expect(router.navigateByUrl).toHaveBeenCalledWith("/");
  });
});
