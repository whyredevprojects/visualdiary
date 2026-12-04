// Team admins (docs/planning-poker/custom-kinds-ux.md, section 3): every endpoint of section
// 3.2 for each role, and the races the conditional statements must hold against.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type {
  CreateTeamResponse,
  InviteDto,
  StartSessionResponse,
  TeamDetailDto,
  TeamRoomDto,
  TeamSummaryDto,
} from "../../src/app/shared/team-api";
import * as store from "../api/store";
import { signUp, type TestClient } from "./helpers";

const OWNER_ONLY = "Only the team owner can do that";
const MANAGERS_ONLY = "Only the team's owner or an admin can do that";

/** A team with an owner, an admin, a plain member and an outsider. */
async function setup() {
  const owner = await signUp("Olive Owner");
  const admin = await signUp("Ada Admin");
  const member = await signUp("Max Member");
  const outsider = await signUp("Otto Outsider");
  const { team, invite } = await owner.json<CreateTeamResponse>(
    "POST",
    "/api/teams",
    { name: "Platform" },
    201,
  );
  for (const client of [admin, member]) {
    await client.json("POST", "/api/invites/accept", { token: invite.token });
  }
  const t = `/api/teams/${team.id}`;
  await owner.json<TeamDetailDto>("POST", `${t}/members/${admin.id}/make-admin`);
  return { owner, admin, member, outsider, team, t, invite };
}

const roleOf = (teamId: string, userId: string) => store.memberRole(env.DB, teamId, userId);

async function newRoom(client: TestClient, t: string, name: string): Promise<TeamRoomDto> {
  return client.json<TeamRoomDto>("POST", `${t}/rooms`, { name }, 201);
}

describe("roles", () => {
  it("ADM-01: the team lists the owner, then admins, then members, with their roles", async () => {
    const { owner, admin, member, invite, t } = await setup();
    const late = await signUp("Lee Late");
    await late.json("POST", "/api/invites/accept", { token: invite.token });
    await owner.json("POST", `${t}/members/${late.id}/make-admin`);
    const detail = await member.json<TeamDetailDto>("GET", t);
    expect(detail.role).toBe("member");
    expect(detail.members.map((m) => [m.userId, m.role])).toEqual([
      [owner.id, "owner"],
      [admin.id, "admin"],
      [late.id, "admin"],
      [member.id, "member"],
    ]);
    expect((await admin.json<TeamDetailDto>("GET", t)).role).toBe("admin");
    const list = await admin.json<TeamSummaryDto[]>("GET", "/api/teams");
    expect(list.map((x) => x.role)).toEqual(["admin"]);
  });

  it("ADM-02: the role column takes owner, admin or member only", async () => {
    const { owner, team } = await setup();
    await expect(
      env.DB.prepare("UPDATE team_members SET role = 'superuser' WHERE team_id = ? AND user_id = ?")
        .bind(team.id, owner.id)
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/);
    expect(await roleOf(team.id, owner.id)).toBe("owner");
  });

  it("ADM-03: people who join by invite are plain members", async () => {
    const { t, member } = await setup();
    const detail = await member.json<TeamDetailDto>("GET", t);
    expect(detail.members.find((m) => m.userId === member.id)?.role).toBe("member");
  });
});

describe("what each role may do", () => {
  it("ADM-10: rename the team: owner and admin; 403 for a member, 404 for an outsider", async () => {
    const { owner, admin, member, outsider, t } = await setup();
    expect((await owner.json<TeamDetailDto>("PATCH", t, { name: "A" })).name).toBe("A");
    const renamed = await admin.json<TeamDetailDto>("PATCH", t, { name: "B" });
    expect(renamed).toMatchObject({ name: "B", role: "admin" });
    expect((await member.error("PATCH", t, { name: "C" }, 403)).error.message).toBe(MANAGERS_ONLY);
    await outsider.error("PATCH", t, { name: "D" }, 404);
    expect((await owner.json<TeamDetailDto>("GET", t)).name).toBe("B");
  });

  it("ADM-11: delete the team: the owner only", async () => {
    const { owner, admin, member, outsider, t } = await setup();
    expect((await admin.error("DELETE", t, undefined, 403)).error.message).toBe(OWNER_ONLY);
    await member.error("DELETE", t, undefined, 403);
    await outsider.error("DELETE", t, undefined, 404);
    await owner.json("DELETE", t, undefined, 204);
    await admin.error("GET", t, undefined, 404);
  });

  it("ADM-12: the invite link: owner and admin replace it or turn it off; not a member", async () => {
    const { owner, admin, member, outsider, t } = await setup();
    await member.error("POST", `${t}/invite`, {}, 403);
    await member.error("DELETE", `${t}/invite`, undefined, 403);
    await outsider.error("POST", `${t}/invite`, {}, 404);
    const fresh = await admin.json<InviteDto>("POST", `${t}/invite`, {}, 201);
    expect((await member.json<TeamDetailDto>("GET", t)).invite).toEqual(fresh);
    await admin.json("DELETE", `${t}/invite`, undefined, 204);
    expect((await owner.json<TeamDetailDto>("GET", t)).invite).toBeNull();
    await owner.json<InviteDto>("POST", `${t}/invite`, {}, 201);
  });

  it("ADM-13: an admin leaves like a member", async () => {
    const { admin, owner, t, team } = await setup();
    await admin.json("POST", `${t}/leave`, {}, 204);
    await admin.error("GET", t, undefined, 404);
    expect(await roleOf(team.id, admin.id)).toBeNull();
    expect((await owner.json<TeamDetailDto>("GET", t)).members).toHaveLength(2);
  });

  it("ADM-14: removing: the owner removes admins and members", async () => {
    const { owner, admin, member, t, team } = await setup();
    await owner.json("DELETE", `${t}/members/${admin.id}`, undefined, 204);
    await owner.json("DELETE", `${t}/members/${member.id}`, undefined, 204);
    expect(await roleOf(team.id, admin.id)).toBeNull();
    expect(await roleOf(team.id, member.id)).toBeNull();
  });

  it("ADM-15: removing: an admin removes members and other admins, never the owner", async () => {
    const { owner, admin, member, invite, t, team } = await setup();
    const other = await signUp("Ann Other");
    await other.json("POST", "/api/invites/accept", { token: invite.token });
    await owner.json("POST", `${t}/members/${other.id}/make-admin`);
    const err = await admin.error("DELETE", `${t}/members/${owner.id}`, undefined, 409);
    expect(err.error.message).toBe("The team's owner can't be removed");
    expect(await roleOf(team.id, owner.id)).toBe("owner");
    await admin.json("DELETE", `${t}/members/${member.id}`, undefined, 204);
    await admin.json("DELETE", `${t}/members/${other.id}`, undefined, 204);
    expect(await roleOf(team.id, member.id)).toBeNull();
    expect(await roleOf(team.id, other.id)).toBeNull();
    // Someone who isn't in the team
    await admin.error("DELETE", `${t}/members/${member.id}`, undefined, 404);
  });

  it("ADM-16: removing: a member can't; an outsider gets 404", async () => {
    const { admin, member, outsider, t } = await setup();
    const err = await member.error("DELETE", `${t}/members/${admin.id}`, undefined, 403);
    expect(err.error.message).toBe(MANAGERS_ONLY);
    await outsider.error("DELETE", `${t}/members/${member.id}`, undefined, 404);
  });

  it("ADM-17: make-owner: the owner only; the old owner becomes an admin", async () => {
    const { owner, admin, member, outsider, t, team } = await setup();
    for (const client of [admin, member]) {
      await client.error("POST", `${t}/members/${member.id}/make-owner`, {}, 403);
    }
    await outsider.error("POST", `${t}/members/${member.id}/make-owner`, {}, 404);
    const after = await owner.json<TeamDetailDto>("POST", `${t}/members/${member.id}/make-owner`);
    expect(after.role).toBe("admin");
    expect(await roleOf(team.id, member.id)).toBe("owner");
    expect(await roleOf(team.id, owner.id)).toBe("admin");
    // Other admins stay admins
    expect(await roleOf(team.id, admin.id)).toBe("admin");
    // The old owner can leave like anyone else
    await owner.json("POST", `${t}/leave`, {}, 204);
  });

  it("ADM-18: make-owner to an admin: one owner, the old one an admin", async () => {
    const { owner, admin, t, team } = await setup();
    await owner.json("POST", `${t}/members/${admin.id}/make-owner`);
    const { results } = await env.DB.prepare(
      "SELECT role FROM team_members WHERE team_id = ? AND role = 'owner'",
    )
      .bind(team.id)
      .all<{ role: string }>();
    expect(results).toHaveLength(1);
    expect(await roleOf(team.id, admin.id)).toBe("owner");
    expect(await roleOf(team.id, owner.id)).toBe("admin");
  });

  it("ADM-19: make-admin and remove-admin: the owner, idempotent; a member can't", async () => {
    const { owner, admin, member, outsider, t, team } = await setup();
    const make = `${t}/members/${member.id}/make-admin`;
    const unmake = `${t}/members/${admin.id}/remove-admin`;
    for (const path of [make, unmake]) {
      expect((await member.error("POST", path, {}, 403)).error.message).toBe(MANAGERS_ONLY);
      await outsider.error("POST", path, {}, 404);
    }
    expect(await roleOf(team.id, member.id)).toBe("member");
    expect(await roleOf(team.id, admin.id)).toBe("admin");
    const made = await owner.json<TeamDetailDto>("POST", make);
    expect(made.members.find((m) => m.userId === member.id)?.role).toBe("admin");
    await owner.json<TeamDetailDto>("POST", make);
    expect(await roleOf(team.id, member.id)).toBe("admin");
    const unmade = await owner.json<TeamDetailDto>("POST", unmake);
    expect(unmade.members.find((m) => m.userId === admin.id)?.role).toBe("member");
    await owner.json<TeamDetailDto>("POST", unmake);
    expect(await roleOf(team.id, admin.id)).toBe("member");
  });

  it("ADM-19a: an admin promotes a member and demotes another admin", async () => {
    const { admin, member, invite, t, team } = await setup();
    const made = await admin.json<TeamDetailDto>("POST", `${t}/members/${member.id}/make-admin`);
    expect(made.members.find((m) => m.userId === member.id)?.role).toBe("admin");
    const other = await signUp("Ann Other");
    await other.json("POST", "/api/invites/accept", { token: invite.token });
    await admin.json("POST", `${t}/members/${other.id}/make-admin`);
    await admin.json("POST", `${t}/members/${other.id}/remove-admin`);
    expect(await roleOf(team.id, other.id)).toBe("member");
    // The member just made admin demotes the one who promoted them
    await member.json("POST", `${t}/members/${admin.id}/remove-admin`);
    expect(await roleOf(team.id, admin.id)).toBe("member");
  });

  it("ADM-19b: an admin can't demote or promote the owner", async () => {
    const { owner, admin, t, team } = await setup();
    for (const action of ["remove-admin", "make-admin"]) {
      await admin.error("POST", `${t}/members/${owner.id}/${action}`, {}, 409);
    }
    expect(await roleOf(team.id, owner.id)).toBe("owner");
    expect(await store.setAdmin(env.DB, team.id, owner.id, admin.id, false)).toBe(false);
    expect(await roleOf(team.id, owner.id)).toBe("owner");
  });

  it("ADM-19c: a member can't promote, demote or remove anyone", async () => {
    const { owner, admin, member, invite, t, team } = await setup();
    const other = await signUp("Ann Other");
    await other.json("POST", "/api/invites/accept", { token: invite.token });
    for (const target of [owner, admin, other]) {
      for (const action of ["make-admin", "remove-admin"]) {
        await member.error("POST", `${t}/members/${target.id}/${action}`, {}, 403);
      }
      await member.error("DELETE", `${t}/members/${target.id}`, undefined, 403);
    }
    expect(await roleOf(team.id, owner.id)).toBe("owner");
    expect(await roleOf(team.id, admin.id)).toBe("admin");
    expect(await roleOf(team.id, other.id)).toBe("member");
    // ...nor through the statements directly
    expect(await store.setAdmin(env.DB, team.id, other.id, member.id, true)).toBe(false);
    expect(await store.removeMember(env.DB, team.id, other.id, member.id)).toBe(false);
  });

  it("ADM-20: make-admin and remove-admin: 409 for the owner, 404 for someone not in it", async () => {
    const { owner, outsider, t } = await setup();
    await owner.error("POST", `${t}/members/${owner.id}/make-admin`, {}, 409);
    await owner.error("POST", `${t}/members/${owner.id}/remove-admin`, {}, 409);
    await owner.error("POST", `${t}/members/${outsider.id}/make-admin`, {}, 404);
    await owner.error("POST", `${t}/members/${crypto.randomUUID()}/remove-admin`, {}, 404);
  });

  it("ADM-21: rooms: owner and admin archive, unarchive and delete; a member can't", async () => {
    const { owner, admin, member, outsider, t } = await setup();
    const room = await newRoom(member, t, "Checkout");
    const r = `${t}/rooms/${room.id}`;
    const err = await member.error("PATCH", r, { archived: true }, 403);
    expect(err.error.message).toBe(MANAGERS_ONLY);
    await member.error("DELETE", r, undefined, 403);
    await outsider.error("PATCH", r, { archived: true }, 404);
    await outsider.error("DELETE", r, undefined, 404);
    // Any member still renames
    await member.json<TeamRoomDto>("PATCH", r, { name: "Payments" });
    expect((await admin.json<TeamRoomDto>("PATCH", r, { archived: true })).archivedAt).not.toBe(
      null,
    );
    expect((await admin.json<TeamRoomDto>("PATCH", r, { archived: false })).archivedAt).toBeNull();
    await admin.json("DELETE", r, undefined, 204);
    const other = await newRoom(member, t, "Other");
    await owner.json<TeamRoomDto>("PATCH", `${t}/rooms/${other.id}`, { archived: true });
    await owner.json("DELETE", `${t}/rooms/${other.id}`, undefined, 204);
  });

  it("ADM-22: everything else stays open to every member", async () => {
    const { member, t, team } = await setup();
    const general = team.rooms[0];
    if (!general) throw new Error("no General room");
    const { session } = await member.json<StartSessionResponse>(
      "POST",
      `${t}/rooms/${general.id}/sessions`,
      { name: "S" },
      201,
    );
    await member.json("POST", `${t}/sessions/${session.id}/close`);
    await member.json("POST", `${t}/sessions/${session.id}/reopen`);
  });
});

/*
 * Races: the route reads roles first; the write must hold on its own when another request
 * commits in between. Each test makes the other change first, then runs the stale write.
 */
describe("concurrent role changes", () => {
  it("ADM-30: an admin's stale removal or demotion of someone just made owner is a no-op", async () => {
    const { owner, admin, member, t, team } = await setup();
    // The handover commits between the admin's read and their write
    expect(await store.transferOwnership(env.DB, team.id, owner.id, member.id)).toBe(true);
    expect(await store.setAdmin(env.DB, team.id, member.id, admin.id, false)).toBe(false);
    expect(await store.removeMember(env.DB, team.id, member.id, admin.id)).toBe(false);
    expect(await roleOf(team.id, member.id)).toBe("owner");
    await admin.error("DELETE", `${t}/members/${member.id}`, undefined, 409);
    await admin.error("POST", `${t}/members/${member.id}/remove-admin`, {}, 409);
    // The old owner is an admin now, so an admin may act on them
    await admin.json("POST", `${t}/members/${owner.id}/remove-admin`);
    expect(await roleOf(team.id, owner.id)).toBe("member");
  });

  it("ADM-31: an admin's removal after being demoted is a no-op", async () => {
    const { owner, admin, member, t, team } = await setup();
    await owner.json("POST", `${t}/members/${admin.id}/remove-admin`);
    expect(await store.removeMember(env.DB, team.id, member.id, admin.id)).toBe(false);
    expect(await roleOf(team.id, member.id)).toBe("member");
    await admin.error("DELETE", `${t}/members/${member.id}`, undefined, 403);
  });

  it("ADM-32: an admin's removal never removes someone who just became owner", async () => {
    const { owner, admin, member, team } = await setup();
    await owner.json("POST", `/api/teams/${team.id}/members/${member.id}/make-owner`);
    expect(await store.removeMember(env.DB, team.id, member.id, admin.id)).toBe(false);
    expect(await roleOf(team.id, member.id)).toBe("owner");
  });

  it("ADM-33: after a handover the old owner, now an admin, can't demote the new owner", async () => {
    const { owner, member, admin, team } = await setup();
    await owner.json("POST", `/api/teams/${team.id}/members/${admin.id}/make-owner`);
    // As an admin they still manage admins...
    expect(await store.setAdmin(env.DB, team.id, member.id, owner.id, true)).toBe(true);
    expect(await roleOf(team.id, member.id)).toBe("admin");
    // ...but can't demote the new owner
    expect(await store.setAdmin(env.DB, team.id, admin.id, owner.id, false)).toBe(false);
    expect(await roleOf(team.id, admin.id)).toBe("owner");
  });

  it("ADM-34: a handover to an admin leaves exactly one owner", async () => {
    const { owner, admin, team } = await setup();
    expect(await store.transferOwnership(env.DB, team.id, owner.id, admin.id)).toBe(true);
    // The same request again (another tab): the caller isn't the owner any more
    expect(await store.transferOwnership(env.DB, team.id, owner.id, admin.id)).toBe(false);
    const owners = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND role = 'owner'",
    )
      .bind(team.id)
      .first<{ n: number }>();
    expect(owners?.n).toBe(1);
  });

  it("ADM-35: an admin's archive or delete after being demoted changes nothing", async () => {
    const { owner, admin, member, t, team } = await setup();
    const room = await newRoom(member, t, "Checkout");
    await owner.json("POST", `${t}/members/${admin.id}/remove-admin`);
    const now = Date.now();
    expect((await store.archiveRoom(env.DB, team.id, room.id, admin.id, now)).archived).toBe(false);
    expect((await store.deleteRoom(env.DB, team.id, room.id, admin.id)).deleted).toBe(false);
    expect(await store.roomOf(env.DB, team.id, room.id)).toMatchObject({ archived_at: null });
  });
});
