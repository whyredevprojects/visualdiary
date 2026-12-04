import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANN, provideFakeAccounts, signIn } from "../../testing/fake-auth";
import {
  createTeamApiStub,
  member,
  notFound,
  TEAM_ID,
  type TeamApiStub,
  teamDetail,
  teamRoom,
  teamSession,
} from "../../testing/team-api-stub";
import { AuthService } from "../auth/auth.service";
import { ApiError, TeamApiService } from "../services/team-api.service";
import { LIMITS } from "../shared/team-api";
import { TeamPageComponent } from "./team-page";

let api: TeamApiStub;
let router: Router;

const BOB = member({ userId: "user-bob", name: "Bob", role: "member" });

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
      provideFakeAccounts(),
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
  it("TEAM-10: the owner sees the team's link", async () => {
    const c = await setup();
    expect(c.inviteUrl()).toBe(`${location.origin}/join/tok`);
  });

  it("TEAM-11: members see it too", async () => {
    const c = await setup(teamDetail({ role: "member" }));
    expect(c.isOwner()).toBe(false);
    expect(c.inviteUrl()).toBe(`${location.origin}/join/tok`);
  });

  it("TEAM-12: no link when it's turned off", async () => {
    const c = await setup(teamDetail({ invite: null }));
    expect(c.inviteUrl()).toBeNull();
  });

  it("TEAM-13: regenerating asks first, then shows the new link", async () => {
    api.regenerateInvite.mockResolvedValue({ token: "new", path: "/join/new", createdAt: 9 });
    const c = await setup();
    c.confirmRegenerate();
    expect(c.pending()?.confirmLabel).toBe("Create new link");
    await c.runPending();
    expect(api.regenerateInvite).toHaveBeenCalledWith(TEAM_ID);
    expect(c.inviteUrl()).toBe(`${location.origin}/join/new`);
    expect(c.team()?.invite).toEqual({ token: "new", path: "/join/new", createdAt: 9 });
  });

  it("TEAM-14: with no link yet, creating one doesn't ask", async () => {
    api.regenerateInvite.mockResolvedValue({ token: "new", path: "/join/new", createdAt: 9 });
    const c = await setup(teamDetail({ invite: null }));
    c.confirmRegenerate();
    await vi.waitFor(() => expect(api.regenerateInvite).toHaveBeenCalled());
    expect(c.pending()).toBeNull();
  });
});

describe("rooms", () => {
  const LEDGER = teamRoom({
    id: "room-ledger",
    name: "ledger",
    sessionCount: 14,
    lastSessionAt: 50,
  });
  const GENERAL = teamRoom({ id: "room-general", name: "General", present: 2 });
  const CHECKOUT = teamRoom({ liveSession: teamSession(), present: 5 });

  it("TEAM-20: rooms are alphabetical, case-insensitive, with their status", async () => {
    const c = await setup(teamDetail({ rooms: [LEDGER, CHECKOUT, GENERAL] }));
    expect(c.roomRows().map((r) => r.room.name)).toEqual(["Checkout", "General", "ledger"]);
    expect(c.roomRows().map((r) => r.status.kind)).toEqual(["live", "waiting", "history"]);
    expect(c.roomRows()[0]?.status.text).toBe("Live · 5 people");
    expect(c.roomRows()[0]?.status.spoken).toBe("live, 5 people");
    expect(c.roomRows()[1]?.status.text).toBe("2 waiting");
    expect(c.roomRows()[2]?.status.text).toMatch(/^Last session .+ · 14 sessions$/);
    expect(c.liveRooms().map((r) => r.id)).toEqual([CHECKOUT.id]);
    expect(c.roomLink(CHECKOUT)).toEqual(["/team", TEAM_ID, "room", CHECKOUT.id]);
  });

  it("TEAM-21: a new room is added to the list without leaving the page", async () => {
    const c = await setup(teamDetail({ rooms: [GENERAL] }));
    const created = teamRoom({ id: "room-new", name: "Apollo" });
    api.createRoom.mockResolvedValue(created);
    c.openNameDialog({ kind: "new-room" });
    expect(c.nameDialogText().submit).toBe("Create");
    await c.submitName("Apollo");
    expect(api.createRoom).toHaveBeenCalledWith(TEAM_ID, "Apollo");
    expect(c.rooms().map((r) => r.name)).toEqual(["Apollo", "General"]);
    expect(c.nameDialog()).toBeNull();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("TEAM-22: a name clash shows the API's field message in the dialog", async () => {
    const c = await setup(teamDetail({ rooms: [CHECKOUT] }));
    api.createRoom.mockRejectedValue(
      new ApiError(409, "name_taken", "Conflict", {
        name: "There's already a room called Checkout",
      }),
    );
    c.openNameDialog({ kind: "new-room" });
    await c.submitName("checkout");
    expect(c.nameError()).toBe("There's already a room called Checkout");
    expect(c.nameDialog()).not.toBeNull();
  });

  it("TEAM-23: at the room limit New room is disabled", async () => {
    const rooms = Array.from({ length: LIMITS.roomsPerTeam }, (_, i) =>
      teamRoom({ id: `r${i}`, name: `Room ${i}` }),
    );
    const c = await setup(teamDetail({ rooms }));
    expect(c.atRoomLimit()).toBe(true);
  });

  it("TEAM-24: rename a room from its menu", async () => {
    const c = await setup(teamDetail({ rooms: [CHECKOUT] }));
    api.updateRoom.mockResolvedValue({ ...CHECKOUT, name: "Payments" });
    c.onRoomAction(CHECKOUT, "rename");
    expect(c.nameDialogText()).toMatchObject({ label: "Rename room", value: "Checkout" });
    await c.submitName("Payments");
    expect(api.updateRoom).toHaveBeenCalledWith(TEAM_ID, CHECKOUT.id, { name: "Payments" });
    expect(c.rooms()[0]?.name).toBe("Payments");
  });

  it("TEAM-25: archiving asks first (mentioning the live session), then reloads", async () => {
    const c = await setup(teamDetail({ rooms: [CHECKOUT] }));
    api.updateRoom.mockResolvedValue({ ...CHECKOUT, archivedAt: 9, liveSession: null });
    c.onRoomAction(CHECKOUT, "archive");
    expect(c.pending()?.message).toContain("The live session will end.");
    expect(api.updateRoom).not.toHaveBeenCalled();
    api.team.mockResolvedValue(
      teamDetail({ archivedRooms: [{ ...CHECKOUT, archivedAt: 9, liveSession: null }] }),
    );
    await c.runPending();
    expect(api.updateRoom).toHaveBeenCalledWith(TEAM_ID, CHECKOUT.id, { archived: true });
    expect(c.rooms()).toEqual([]);
    expect(c.archivedRooms().map((r) => r.id)).toEqual([CHECKOUT.id]);
  });

  it("TEAM-26: unarchive doesn't ask", async () => {
    const archived = teamRoom({ archivedAt: 9 });
    const c = await setup(teamDetail({ archivedRooms: [archived] }));
    api.updateRoom.mockResolvedValue({ ...archived, archivedAt: null });
    c.onRoomAction(archived, "unarchive");
    await vi.waitFor(() =>
      expect(api.updateRoom).toHaveBeenCalledWith(TEAM_ID, archived.id, { archived: false }),
    );
    expect(c.pending()).toBeNull();
  });

  it("TEAM-27: delete asks with the session count, then removes the row", async () => {
    const c = await setup(teamDetail({ rooms: [LEDGER, GENERAL] }));
    api.deleteRoom.mockResolvedValue(undefined);
    c.onRoomAction(LEDGER, "delete");
    expect(c.pending()?.title).toBe("Delete ledger and its 14 sessions?");
    expect(c.pending()?.confirmLabel).toBe("Delete room");
    await c.runPending();
    expect(api.deleteRoom).toHaveBeenCalledWith(TEAM_ID, LEDGER.id);
    expect(c.rooms().map((r) => r.id)).toEqual([GENERAL.id]);
  });

  it("TEAM-28: copy link copies the room's permanent URL", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const c = await setup(teamDetail({ rooms: [GENERAL] }));
    await c.copyLink(GENERAL);
    expect(writeText).toHaveBeenCalledWith(`${location.origin}/team/${TEAM_ID}/room/${GENERAL.id}`);
    expect(c.notice()).toBe("Link to General copied.");
  });

  it("TEAM-29: failures show the API's message", async () => {
    const c = await setup(teamDetail({ archivedRooms: [teamRoom({ archivedAt: 9 })] }));
    api.updateRoom.mockRejectedValue(
      new ApiError(409, "name_taken", "Rename the other Checkout first"),
    );
    c.onRoomAction(teamRoom({ archivedAt: 9 }), "unarchive");
    await vi.waitFor(() => expect(c.actionError()).toBe("Rename the other Checkout first"));
    expect(c.busy()).toBeNull();
  });
});

describe("members", () => {
  it("TEAM-30: the owner can't leave while others remain", async () => {
    const c = await setup(teamDetail({ members: [member(), BOB] }));
    expect(c.ownerMustHandOver()).toBe(true);
    c.confirmLeave();
    expect(c.pending()).toBeNull();
    expect(c.actionError()).toMatch(/Make someone else the owner/);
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
    // A former owner still sees the link (any member can share it)
    expect(c.inviteUrl()).toBe(`${location.origin}/join/tok`);
  });

  it("TEAM-34: rename and delete", async () => {
    const c = await setup();
    api.renameTeam.mockResolvedValue(teamDetail({ name: "Core" }));
    c.openNameDialog({ kind: "rename-team" });
    expect(c.nameDialogText()).toMatchObject({ label: "Rename team", value: "Platform" });
    await c.submitName("Core");
    expect(api.renameTeam).toHaveBeenCalledWith(TEAM_ID, "Core");
    expect(c.team()?.name).toBe("Core");
    expect(c.nameDialog()).toBeNull();

    api.deleteTeam.mockResolvedValue(undefined);
    c.confirmDelete();
    await c.runPending();
    expect(api.deleteTeam).toHaveBeenCalledWith(TEAM_ID);
    expect(router.navigateByUrl).toHaveBeenCalledWith("/");
  });
});

describe("admins", () => {
  const ADA = member({ userId: "user-ada", name: "Ada", role: "admin" });
  const OWNER = member({ userId: "user-olive", name: "Olive", role: "owner" });

  it("TEAM-35: the row menus follow section 3.3's table", async () => {
    const asOwner = await setup(teamDetail({ members: [member(), ADA, BOB] }));
    expect(asOwner.memberActions(member())).toEqual([]);
    expect(asOwner.memberActions(ADA)).toEqual(["remove-admin", "make-owner", "remove"]);
    expect(asOwner.memberActions(BOB)).toEqual(["make-admin", "make-owner", "remove"]);

    const me = member({ role: "admin" });
    const asAdmin = await setup(teamDetail({ role: "admin", members: [OWNER, me, ADA, BOB] }));
    expect(asAdmin.canManage()).toBe(true);
    expect(asAdmin.isOwner()).toBe(false);
    expect(asAdmin.memberActions(OWNER)).toEqual([]);
    expect(asAdmin.memberActions(ADA)).toEqual(["remove-admin", "remove"]);
    expect(asAdmin.memberActions(me)).toEqual([]);
    expect(asAdmin.memberActions(BOB)).toEqual(["make-admin", "remove"]);

    const asMember = await setup(teamDetail({ role: "member", members: [OWNER, ADA, BOB] }));
    expect(asMember.canManage()).toBe(false);
    expect([OWNER, ADA, BOB].flatMap((m) => asMember.memberActions(m))).toEqual([]);
  });

  it("TEAM-36: make admin asks first; remove admin doesn't", async () => {
    const c = await setup(teamDetail({ members: [member(), BOB] }));
    api.makeAdmin.mockResolvedValue(teamDetail({ members: [member(), { ...BOB, role: "admin" }] }));
    c.confirmMakeAdmin(BOB);
    expect(c.pending()).toMatchObject({ title: "Make Bob an admin?", confirmLabel: "Make admin" });
    expect(c.pending()?.message).toContain("They can't delete the team");
    await c.runPending();
    expect(api.makeAdmin).toHaveBeenCalledWith(TEAM_ID, BOB.userId);
    expect(c.team()?.members[1]?.role).toBe("admin");

    api.removeAdmin.mockResolvedValue(teamDetail({ members: [member(), BOB] }));
    await c.removeAdmin({ ...BOB, role: "admin" });
    expect(api.removeAdmin).toHaveBeenCalledWith(TEAM_ID, BOB.userId);
    expect(c.pending()).toBeNull();
    expect(c.team()?.members[1]?.role).toBe("member");
  });

  it("TEAM-37: make owner says you stay as an admin", async () => {
    const c = await setup(teamDetail({ members: [member(), BOB] }));
    c.confirmMakeOwner(BOB);
    expect(c.pending()?.message).toBe(
      "They'll be able to delete the team and manage its admins. You'll stay in the team as an admin.",
    );
  });

  it("TEAM-38: badges and the meta line show the roles", async () => {
    api.team.mockResolvedValue(
      teamDetail({ role: "admin", members: [OWNER, member({ role: "admin" }), BOB] }),
    );
    const fixture = TestBed.createComponent(TeamPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain("3 members · you're an admin");
    const badges = Array.from(el.querySelectorAll(".rows wa-badge")).map((b) =>
      b.textContent?.trim(),
    );
    expect(badges).toEqual(["Owner", "Admin"]);
    // An admin's menus: only Bob's row has one
    expect(el.querySelectorAll(".rows wa-dropdown")).toHaveLength(1);
    fixture.destroy();
  });
});

describe("rendering", () => {
  it("TEAM-40: rows, Live now, members and archived rooms render", async () => {
    api.team.mockResolvedValue(
      teamDetail({
        rooms: [
          teamRoom({ liveSession: teamSession(), present: 5 }),
          teamRoom({ id: "r2", name: "General" }),
        ],
        archivedRooms: [teamRoom({ id: "r3", name: "Old", archivedAt: 9 })],
      }),
    );
    const fixture = TestBed.createComponent(TeamPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const text = el.textContent ?? "";
    expect(text).toContain("Live now");
    expect(text).toContain("Sprint 42 refinement");
    expect(text).toContain("Live · 5 people");
    expect(text).toContain("No sessions yet");
    expect(text).toContain("Members (1)");
    expect(text).toContain("Archived rooms (1)");
    const link = el.querySelector(".room-link");
    expect(link?.getAttribute("aria-label")).toBe("Checkout, live, 5 people");
    fixture.destroy();
  });

  it("TEAM-41: a team without rooms shows the empty state", async () => {
    api.team.mockResolvedValue(teamDetail());
    const fixture = TestBed.createComponent(TeamPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain("No rooms yet.");
    fixture.destroy();
  });
});
