import { describe, expect, it } from "vitest";
import type { InvitePreviewDto, MeDto, TeamDetailDto } from "../../src/shared/api-types";
import {
  createEntry,
  createSprint,
  createTeam,
  expectStatus,
  joinTeam,
  signUp,
  TestClient,
} from "../helpers";

async function adminAndMember() {
  const admin = await signUp("Admin");
  const member = await signUp("Member");
  const team = await createTeam(admin, "Rockets");
  await joinTeam(member, admin, team.id);
  return { admin, member, team };
}

async function userId(client: { json: <T>(m: string, p: string) => Promise<T> }) {
  return (await client.json<MeDto>("GET", "/api/me")).user.id;
}

describe("create & read teams", () => {
  it("makes the creator an admin and shows them the invite code", async () => {
    const alice = await signUp("Alice");
    const team = await createTeam(alice, "  Rockets  ");
    expect(team.name).toBe("Rockets");
    expect(team.role).toBe("admin");
    expect(team.inviteCode).toEqual(expect.any(String));
    expect(team.inviteCode?.length).toBeGreaterThanOrEqual(16);
    expect(team.members).toEqual([
      expect.objectContaining({ name: "Alice", email: alice.email, role: "admin" }),
    ]);

    const me = await alice.json<MeDto>("GET", "/api/me");
    expect(me.teams).toEqual([{ id: team.id, name: "Rockets", role: "admin" }]);
  });

  it("validates the team name", async () => {
    const alice = await signUp();
    await expectStatus(await alice.request("POST", "/api/teams", { name: "   " }), 400);
    await expectStatus(await alice.request("POST", "/api/teams", { name: "x".repeat(81) }), 400);
    await expectStatus(await alice.request("POST", "/api/teams", {}), 400);
    const body = await expectStatus(await alice.request("POST", "/api/teams", { name: 5 }), 400);
    expect(body.error.fields).toHaveProperty("name");
  });

  it("rejects a malformed JSON body with 400", async () => {
    const alice = await signUp();
    // TestClient JSON-encodes; a bare string is valid JSON but the wrong shape.
    await expectStatus(await alice.request("POST", "/api/teams", "not an object"), 400);
  });

  it("requires a session", async () => {
    await expectStatus(await new TestClient().request("POST", "/api/teams", { name: "X" }), 401);
  });

  it("hides the invite code from plain members", async () => {
    const { member, team } = await adminAndMember();
    const seen = await member.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    expect(seen.role).toBe("member");
    expect(seen.inviteCode).toBeNull();
    expect(seen.members.map((m) => m.name)).toEqual(["Admin", "Member"]);
  });

  it("returns 404 to non-members and for unknown ids", async () => {
    const { team } = await adminAndMember();
    const outsider = await signUp("Outsider");
    for (const [method, path] of [
      ["GET", `/api/teams/${team.id}`],
      ["PATCH", `/api/teams/${team.id}`],
      ["DELETE", `/api/teams/${team.id}`],
      ["POST", `/api/teams/${team.id}/invite-code`],
      ["GET", `/api/teams/${team.id}/sprints`],
      ["POST", `/api/teams/${team.id}/sprints`],
    ] as const) {
      const body = method === "GET" || method === "DELETE" ? undefined : { name: "X" };
      await expectStatus(await outsider.request(method, path, body), 404);
    }
    await expectStatus(await outsider.request("GET", "/api/teams/does-not-exist"), 404);
  });
});

describe("invites", () => {
  it("previews and accepts an invite", async () => {
    const admin = await signUp("Admin");
    const team = await createTeam(admin, "Rockets");
    const bob = await signUp("Bob");

    const preview = await bob.json<InvitePreviewDto>("GET", `/api/invites/${team.inviteCode}`);
    expect(preview).toEqual({ teamId: team.id, teamName: "Rockets", alreadyMember: false });

    const accepted = await bob.json<InvitePreviewDto>(
      "POST",
      `/api/invites/${team.inviteCode}/accept`,
    );
    expect(accepted).toEqual({ teamId: team.id, teamName: "Rockets", alreadyMember: true });

    const me = await bob.json<MeDto>("GET", "/api/me");
    expect(me.teams).toEqual([{ id: team.id, name: "Rockets", role: "member" }]);
    const again = await bob.json<InvitePreviewDto>("GET", `/api/invites/${team.inviteCode}`);
    expect(again.alreadyMember).toBe(true);
  });

  it("accepting twice is idempotent and doesn't downgrade an admin", async () => {
    const admin = await signUp("Admin");
    const team = await createTeam(admin);
    const bob = await signUp("Bob");
    await bob.json("POST", `/api/invites/${team.inviteCode}/accept`);
    await bob.json("POST", `/api/invites/${team.inviteCode}/accept`);
    await admin.json("POST", `/api/invites/${team.inviteCode}/accept`);

    const detail = await admin.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    expect(detail.members.map((m) => [m.name, m.role])).toEqual([
      ["Admin", "admin"],
      ["Bob", "member"],
    ]);
  });

  it("returns 404 for an unknown code", async () => {
    const bob = await signUp();
    await expectStatus(await bob.request("GET", "/api/invites/nope"), 404);
    await expectStatus(await bob.request("POST", "/api/invites/nope/accept"), 404);
  });

  it("requires a session", async () => {
    const admin = await signUp();
    const team = await createTeam(admin);
    await expectStatus(
      await new TestClient().request("GET", `/api/invites/${team.inviteCode}`),
      401,
    );
  });

  it("rotating the code invalidates the old one", async () => {
    const admin = await signUp("Admin");
    const team = await createTeam(admin);
    const rotated = await admin.json<TeamDetailDto>("POST", `/api/teams/${team.id}/invite-code`);
    expect(rotated.inviteCode).toEqual(expect.any(String));
    expect(rotated.inviteCode).not.toBe(team.inviteCode);

    const bob = await signUp("Bob");
    await expectStatus(await bob.request("GET", `/api/invites/${team.inviteCode}`), 404);
    await expectStatus(await bob.request("POST", `/api/invites/${team.inviteCode}/accept`), 404);
    await bob.json("POST", `/api/invites/${rotated.inviteCode}/accept`);
  });
});

describe("admin-only team operations", () => {
  it("admin renames the team", async () => {
    const { admin, member, team } = await adminAndMember();
    const renamed = await admin.json<TeamDetailDto>("PATCH", `/api/teams/${team.id}`, {
      name: "Comets",
    });
    expect(renamed.name).toBe("Comets");
    expect((await member.json<MeDto>("GET", "/api/me")).teams[0]?.name).toBe("Comets");
  });

  it("member cannot rename, rotate, delete, or change roles (403)", async () => {
    const { admin, member, team } = await adminAndMember();
    const adminId = await userId(admin);
    await expectStatus(
      await member.request("PATCH", `/api/teams/${team.id}`, { name: "Mine" }),
      403,
    );
    await expectStatus(await member.request("POST", `/api/teams/${team.id}/invite-code`), 403);
    await expectStatus(await member.request("DELETE", `/api/teams/${team.id}`), 403);
    await expectStatus(
      await member.request("PATCH", `/api/teams/${team.id}/members/${adminId}`, { role: "member" }),
      403,
    );
    await expectStatus(
      await member.request("DELETE", `/api/teams/${team.id}/members/${adminId}`),
      403,
    );

    const detail = await admin.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    expect(detail.name).toBe("Rockets");
    expect(detail.inviteCode).toBe(team.inviteCode);
  });
});

describe("roles and membership", () => {
  it("admin promotes and demotes a member", async () => {
    const { admin, member, team } = await adminAndMember();
    const memberId = await userId(member);

    const promoted = await admin.json<TeamDetailDto>(
      "PATCH",
      `/api/teams/${team.id}/members/${memberId}`,
      {
        role: "admin",
      },
    );
    expect(promoted.members.find((m) => m.userId === memberId)?.role).toBe("admin");
    // The promoted member now sees the invite code.
    expect((await member.json<TeamDetailDto>("GET", `/api/teams/${team.id}`)).inviteCode).toBe(
      team.inviteCode,
    );

    const demoted = await admin.json<TeamDetailDto>(
      "PATCH",
      `/api/teams/${team.id}/members/${memberId}`,
      {
        role: "member",
      },
    );
    expect(demoted.members.find((m) => m.userId === memberId)?.role).toBe("member");
  });

  it("rejects an invalid role", async () => {
    const { admin, member, team } = await adminAndMember();
    const memberId = await userId(member);
    await expectStatus(
      await admin.request("PATCH", `/api/teams/${team.id}/members/${memberId}`, { role: "owner" }),
      400,
    );
  });

  it("returns 404 when changing a non-member's role", async () => {
    const { admin, team } = await adminAndMember();
    const stranger = await signUp();
    const strangerId = await userId(stranger);
    await expectStatus(
      await admin.request("PATCH", `/api/teams/${team.id}/members/${strangerId}`, {
        role: "admin",
      }),
      404,
    );
  });

  it("cannot demote the last admin (409)", async () => {
    const { admin, team } = await adminAndMember();
    const adminId = await userId(admin);
    const body = await expectStatus(
      await admin.request("PATCH", `/api/teams/${team.id}/members/${adminId}`, { role: "member" }),
      409,
    );
    expect(body.error.code).toBe("conflict");
  });

  it("an admin can step down once there is another admin", async () => {
    const { admin, member, team } = await adminAndMember();
    const [adminId, memberId] = [await userId(admin), await userId(member)];
    await admin.json("PATCH", `/api/teams/${team.id}/members/${memberId}`, { role: "admin" });
    const after = await admin.json<TeamDetailDto>(
      "PATCH",
      `/api/teams/${team.id}/members/${adminId}`,
      {
        role: "member",
      },
    );
    expect(after.role).toBe("member");
    expect(after.inviteCode).toBeNull();
  });

  it("cannot remove the last admin, even themselves (409)", async () => {
    const { admin, team } = await adminAndMember();
    const adminId = await userId(admin);
    await expectStatus(
      await admin.request("DELETE", `/api/teams/${team.id}/members/${adminId}`),
      409,
    );
  });

  it("a member can leave", async () => {
    const { admin, member, team } = await adminAndMember();
    const memberId = await userId(member);
    await expectStatus(
      await member.request("DELETE", `/api/teams/${team.id}/members/${memberId}`),
      204,
    );
    expect((await member.json<MeDto>("GET", "/api/me")).teams).toEqual([]);
    await expectStatus(await member.request("GET", `/api/teams/${team.id}`), 404);
    const detail = await admin.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    expect(detail.members.map((m) => m.name)).toEqual(["Admin"]);
  });

  it("an admin can remove a member", async () => {
    const { admin, member, team } = await adminAndMember();
    const memberId = await userId(member);
    await expectStatus(
      await admin.request("DELETE", `/api/teams/${team.id}/members/${memberId}`),
      204,
    );
    await expectStatus(await member.request("GET", `/api/teams/${team.id}`), 404);
    // Removing again → the member is gone.
    await expectStatus(
      await admin.request("DELETE", `/api/teams/${team.id}/members/${memberId}`),
      404,
    );
  });

  it("a removed member can only rejoin with a fresh invite link", async () => {
    const { admin, member, team } = await adminAndMember();
    const memberId = await userId(member);
    await admin.json("DELETE", `/api/teams/${team.id}/members/${memberId}`, undefined, 204);
    await expectStatus(await member.request("POST", `/api/invites/${team.inviteCode}/accept`), 404);

    const fresh = await admin.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    await member.json("POST", `/api/invites/${fresh.inviteCode}/accept`);
    expect((await member.json<MeDto>("GET", "/api/me")).teams).toHaveLength(1);
  });
});

describe("delete team", () => {
  it("admin deletes the team and everything in it", async () => {
    const { admin, member, team } = await adminAndMember();
    const sprint = await createSprint(admin, team.id);
    await createEntry(member, sprint.id);

    await expectStatus(await admin.request("DELETE", `/api/teams/${team.id}`), 204);
    await expectStatus(await admin.request("GET", `/api/teams/${team.id}`), 404);
    await expectStatus(await member.request("GET", `/api/sprints/${sprint.id}/board`), 404);
    expect((await member.json<MeDto>("GET", "/api/me")).teams).toEqual([]);
    await expectStatus(await member.request("GET", `/api/invites/${team.inviteCode}`), 404);
  });
});
