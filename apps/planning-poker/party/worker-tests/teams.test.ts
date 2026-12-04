import { env } from "cloudflare:test";
import { FAKE_COOKIE_NAME } from "@workspace/accounts/testing";
import { describe, expect, it } from "vitest";
import {
  type CreateTeamResponse,
  ID_PATTERN,
  type InviteDto,
  type InvitePreviewDto,
  type JoinTeamResponse,
  type MeDto,
  type StartSessionResponse,
  type TeamDetailDto,
  type TeamSessionDetailDto,
  type TeamSummaryDto,
} from "../../src/app/shared/team-api";
import * as store from "../api/store";
import {
  accounts,
  anonymous,
  dispatch,
  ORIGIN,
  signUp,
  type TestClient,
  withAccounts,
} from "./helpers";

async function createTeam(owner: TestClient, name = "Platform"): Promise<CreateTeamResponse> {
  return owner.json<CreateTeamResponse>("POST", "/api/teams", { name }, 201);
}

async function join(client: TestClient, token: string): Promise<JoinTeamResponse> {
  return client.json<JoinTeamResponse>("POST", "/api/invites/accept", { token });
}

/** The id of the team's General room (every new team has one). */
function generalOf(team: TeamDetailDto): string {
  const room = team.rooms.find((r) => r.name === "General");
  if (!room) throw new Error("No General room");
  return room.id;
}

/** Starts a session in the room (201, started). */
async function startSession(
  client: TestClient,
  teamId: string,
  roomId: string,
  name = "Sprint 42 refinement",
): Promise<StartSessionResponse> {
  return client.json<StartSessionResponse>(
    "POST",
    `/api/teams/${teamId}/rooms/${roomId}/sessions`,
    { name },
    201,
  );
}

/** A team with an owner, one member and a live session in its General room. */
async function teamWithMember() {
  const owner = await signUp("Olive Owner");
  const member = await signUp("Max Member");
  const { team, invite } = await createTeam(owner);
  await join(member, invite.token);
  const roomId = generalOf(team);
  const { session } = await startSession(owner, team.id, roomId);
  return { owner, member, team, invite, session, roomId };
}

describe("account endpoints", () => {
  it("answers 401 to team endpoints without a session", async () => {
    const client = anonymous();
    await client.error("GET", "/api/me", undefined, 401);
    await client.error("GET", "/api/teams", undefined, 401);
    await client.error("POST", "/api/teams", { name: "X" }, 401);
    await client.error("POST", "/api/invites/preview", { token: "a".repeat(43) }, 401);
    await client.error("POST", "/api/invites/accept", { token: "a".repeat(43) }, 401);
  });

  it("no longer serves the Turnstile config or better-auth's own routes", async () => {
    await anonymous().error("GET", "/api/config", undefined, 404);
    await anonymous().error("GET", "/api/auth/get-session", undefined, 404);
    await anonymous().error("POST", "/api/auth/sign-in/email-otp", {}, 404);
  });

  it("reports the session: null without one, the user with one", async () => {
    expect(await anonymous().json("GET", "/api/auth/session")).toEqual({ user: null });
    const client = await signUp("Ann Example");
    const { user } = await client.json<{ user: { id: string; name: string } }>(
      "GET",
      "/api/auth/session",
    );
    expect(user).toMatchObject({ id: client.id, name: "Ann Example" });
  });

  it("returns the signed-in user, and the account name can be changed", async () => {
    const client = await signUp("Ann Example");
    const me = await client.json<MeDto>("GET", "/api/me");
    expect(me.user).toMatchObject({ id: client.id, name: "Ann Example" });
    await client.json("POST", "/api/auth/update-user", { name: "Ann E." });
    expect((await client.json<MeDto>("GET", "/api/me")).user.name).toBe("Ann E.");
  });

  it("sends sign-in to the login page, keeping only a path on this app", async () => {
    // With the fake accounts service bound, the login page is the local dev sign-in form.
    const login = async (next: string) => {
      const res = await anonymous().request(
        "GET",
        `/api/auth/login?next=${encodeURIComponent(next)}`,
      );
      expect(res.status).toBe(302);
      const location = new URL(res.headers.get("Location") ?? "", ORIGIN);
      expect(location.origin).toBe(ORIGIN);
      expect(location.pathname).toBe("/api/auth/dev-login");
      return location.searchParams.get("next");
    };
    expect(await login("/join/abc?x=1")).toBe("/join/abc?x=1");
    expect(await login("https://evil.example/x")).toBe("/");
    expect(await login("//evil.example")).toBe("/");
    expect(await login("/\\evil.example")).toBe("/");
  });

  it("forwards old emailed links to the confirm page", async () => {
    const res = await anonymous().request("GET", "/api/auth/confirm");
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toMatch(/^\/api\/auth\/dev-login\?/);
  });

  it("the dev sign-in form signs in and returns to the app", async () => {
    const client = anonymous();
    const res = await client.request(
      "POST",
      "/api/auth/dev-login",
      undefined,
      { "Content-Type": "application/x-www-form-urlencoded" },
      new URLSearchParams({ email: "dev@example.com", name: "Dev", next: "/team/x" }).toString(),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/team/x");
    expect((await client.json<MeDto>("GET", "/api/me")).user.name).toBe("Dev");
  });

  it("signing out relays the expiring cookie and ends the session", async () => {
    const client = await signUp();
    const res = await client.request("POST", "/api/auth/sign-out");
    expect(res.status).toBe(200);
    const cookies = res.headers.getSetCookie();
    expect(cookies.some((c) => c.startsWith(`${FAKE_COOKIE_NAME}=;`) && /Max-Age=0/.test(c))).toBe(
      true,
    );
    expect(client.cookies.size).toBe(0);
    await client.error("GET", "/api/teams", undefined, 401);
  });

  it("relays a renewed session cookie, on errors too", async () => {
    const client = await signUp("Renee", { renew: true });
    const ok = await client.request("GET", "/api/teams");
    expect(ok.status).toBe(200);
    expect(ok.headers.getSetCookie().some((c) => c.startsWith(`${FAKE_COOKIE_NAME}=`))).toBe(true);
    const missing = await client.request("GET", `/api/teams/${crypto.randomUUID()}`);
    expect(missing.status).toBe(404);
    expect(missing.headers.getSetCookie().some((c) => c.startsWith(`${FAKE_COOKIE_NAME}=`))).toBe(
      true,
    );
  });

  it("answers 503, not 401, when the accounts service can't be asked", async () => {
    const client = await signUp();
    const failing = withAccounts({
      getSession: () => Promise.reject(new Error('Worker "accounts" not found')),
    });
    const res = await dispatch(
      new Request(`${ORIGIN}/api/teams`, { headers: client.headers() }),
      failing,
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: "accounts_unavailable" } });
  });

  it("blocks cross-origin and cross-site writes", async () => {
    const client = await signUp();
    const res = await client.request(
      "POST",
      "/api/teams",
      { name: "X" },
      { Origin: "https://evil.example" },
    );
    expect(res.status).toBe(403);
    // A sibling app on the same registrable domain: its requests carry the session cookie.
    const sibling = await client.request(
      "POST",
      "/api/teams",
      { name: "X" },
      { Origin: "https://tidemark.deskdrawer.work", "Sec-Fetch-Site": "same-site" },
    );
    expect(sibling.status).toBe(403);
    const signOut = await client.request("POST", "/api/auth/sign-out", undefined, {
      "Sec-Fetch-Site": "same-site",
    });
    expect(signOut.status).toBe(403);
    expect(await client.json<TeamSummaryDto[]>("GET", "/api/teams")).toEqual([]);
  });

  it("answers JSON 404 for unknown endpoints", async () => {
    const res = await anonymous().request("GET", "/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: "not_found" } });
  });
});

describe("teams", () => {
  it("creates a team with the creator as owner and an invite link", async () => {
    const owner = await signUp("Olive Owner");
    const { team, invite } = await createTeam(owner, "  Platform   team ");
    expect(team).toMatchObject({
      name: "Platform team",
      role: "owner",
      openSessions: [],
      closedSessions: [],
      archivedRooms: [],
    });
    expect(team.rooms).toEqual([
      {
        id: expect.stringMatching(ID_PATTERN),
        teamId: team.id,
        name: "General",
        createdAt: team.createdAt,
        archivedAt: null,
        liveSession: null,
        present: 0,
        sessionCount: 0,
        lastSessionAt: null,
      },
    ]);
    expect(team.members).toEqual([
      expect.objectContaining({ userId: owner.id, name: "Olive Owner", role: "owner" }),
    ]);
    expect(invite.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(invite.path).toBe(`/join/${invite.token}`);
    expect(team.invite).toEqual(invite);

    const list = await owner.json<TeamSummaryDto[]>("GET", "/api/teams");
    expect(list).toEqual([
      expect.objectContaining({ id: team.id, role: "owner", memberCount: 1, liveSessionCount: 0 }),
    ]);
  });

  it("stores the invite token, so the link can be shown again", async () => {
    const owner = await signUp();
    const { team, invite } = await createTeam(owner);
    const row = await env.DB.prepare("SELECT token FROM team_invites WHERE team_id = ?")
      .bind(team.id)
      .first<{ token: string }>();
    expect(row?.token).toBe(invite.token);
  });

  it("validates names", async () => {
    const owner = await signUp();
    for (const body of [{}, { name: "" }, { name: "   " }, { name: "x".repeat(61) }, { name: 3 }]) {
      const err = await owner.error("POST", "/api/teams", body, 400);
      expect(err.error.fields?.["name"]).toBeDefined();
    }
    await owner.error("POST", "/api/teams", "not an object", 400);
    const { team } = await createTeam(owner);
    await owner.error(
      "POST",
      `/api/teams/${team.id}/rooms/${generalOf(team)}/sessions`,
      { name: "x".repeat(81) },
      400,
    );
    await owner.error("PATCH", `/api/teams/${team.id}`, { name: "" }, 400);
  });

  it("lists only the caller's teams", async () => {
    const a = await signUp();
    const b = await signUp();
    await createTeam(a, "A team");
    await createTeam(b, "B team");
    const list = await a.json<TeamSummaryDto[]>("GET", "/api/teams");
    expect(list.map((t) => t.name)).toEqual(["A team"]);
  });
});

describe("people's names", () => {
  it("come from the accounts service, current, and without email addresses", async () => {
    const { owner, member, team, session } = await teamWithMember();
    await member.json("POST", "/api/auth/update-user", { name: "Maxine Member" });
    const detail = await owner.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    expect(detail.members.map((m) => m.name).sort()).toEqual(["Maxine Member", "Olive Owner"]);
    expect(detail.members.every((m) => !("email" in m))).toBe(true);
    expect(detail.openSessions[0]?.createdByName).toBe("Olive Owner");
    await member.json("POST", `/api/teams/${team.id}/sessions/${session.id}/close`);
    const one = await owner.json<TeamSessionDetailDto>(
      "GET",
      `/api/teams/${team.id}/sessions/${session.id}`,
    );
    expect(one.session.closedByName).toBe("Maxine Member");
  });

  it("are asked in batches the service accepts; unknown accounts show as former", async () => {
    const owner = await signUp("Olive Owner");
    const { team } = await createTeam(owner);
    // More members than one getUsers call takes (100), none of them known to the service.
    const insert = env.DB.prepare(
      "INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, 'member', 1)",
    );
    await env.DB.batch(
      Array.from({ length: 120 }, () => insert.bind(team.id, crypto.randomUUID())),
    );
    const detail = await owner.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    expect(detail.members).toHaveLength(121);
    expect(detail.members.filter((m) => m.name === "Former account")).toHaveLength(120);
    expect(detail.members.find((m) => m.userId === owner.id)?.name).toBe("Olive Owner");
  });

  it("a failing service is a 503, not a team of nameless members", async () => {
    const owner = await signUp();
    const { team } = await createTeam(owner);
    const failing = withAccounts({
      getSession: (cookie) => accounts.getSession(cookie),
      getUsers: () => Promise.reject(new Error("Network connection lost")),
    });
    const res = await dispatch(
      new Request(`${ORIGIN}/api/teams/${team.id}`, { headers: owner.headers() }),
      failing,
    );
    expect(res.status).toBe(503);
  });
});

describe("authorization", () => {
  it("hides every team endpoint from non-members (404)", async () => {
    const { team, session, member, roomId } = await teamWithMember();
    const outsider = await signUp();
    const t = `/api/teams/${team.id}`;
    const s = `${t}/sessions/${session.id}`;
    const r = `${t}/rooms/${roomId}`;
    const cases: [string, string, unknown?][] = [
      ["GET", t],
      ["PATCH", t, { name: "Mine now" }],
      ["DELETE", t],
      ["POST", `${t}/invite`],
      ["DELETE", `${t}/invite`],
      ["POST", `${t}/leave`],
      ["DELETE", `${t}/members/${member.id}`],
      ["POST", `${t}/members/${member.id}/make-owner`],
      ["POST", `${t}/rooms`, { name: "Sneaky" }],
      ["GET", r],
      ["PATCH", r, { name: "Sneaky" }],
      ["PATCH", r, { archived: true }],
      ["DELETE", r],
      ["GET", `${r}/sessions`],
      ["POST", `${r}/sessions`, { name: "Sneaky" }],
      ["GET", s],
      ["POST", `${s}/close`],
      ["POST", `${s}/reopen`],
    ];
    for (const [method, path, body] of cases) {
      const err = await outsider.error(method, path, body, 404);
      expect(err.error.code, `${method} ${path}`).toBe("not_found");
    }
    // Nothing changed.
    const detail = await member.json<TeamDetailDto>("GET", t);
    expect(detail.name).toBe("Platform");
    expect(detail.members).toHaveLength(2);
    expect(detail.openSessions.map((x) => x.id)).toEqual([session.id]);
    expect(detail.rooms.map((x) => [x.name, x.archivedAt])).toEqual([["General", null]]);
  });

  it("answers 404 for junk and unknown ids", async () => {
    const owner = await signUp();
    const { team } = await createTeam(owner);
    await owner.error("GET", "/api/teams/not-a-uuid", undefined, 404);
    await owner.error("GET", `/api/teams/${crypto.randomUUID()}`, undefined, 404);
    await owner.error("GET", `/api/teams/${team.id}/sessions/nope`, undefined, 404);
    await owner.error(
      "GET",
      `/api/teams/${team.id}/sessions/${crypto.randomUUID()}`,
      undefined,
      404,
    );
    await owner.error("GET", `/api/teams/${team.id}/rooms/nope`, undefined, 404);
    await owner.error("GET", `/api/teams/${team.id}/rooms/${crypto.randomUUID()}`, undefined, 404);
  });

  it("does not expose a session or room through another team's path", async () => {
    const { owner, session, roomId } = await teamWithMember();
    const { team: other } = await createTeam(owner, "Other");
    await owner.error("GET", `/api/teams/${other.id}/sessions/${session.id}`, undefined, 404);
    await owner.error("POST", `/api/teams/${other.id}/sessions/${session.id}/close`, {}, 404);
    const r = `/api/teams/${other.id}/rooms/${roomId}`;
    await owner.error("GET", r, undefined, 404);
    await owner.error("PATCH", r, { name: "Moved" }, 404);
    await owner.error("DELETE", r, undefined, 404);
    await owner.error("GET", `${r}/sessions`, undefined, 404);
    await owner.error("POST", `${r}/sessions`, {}, 404);
  });

  it("keeps owner-only actions from members (403)", async () => {
    const { team, owner, member, roomId } = await teamWithMember();
    const t = `/api/teams/${team.id}`;
    const cases: [string, string, unknown?][] = [
      ["PATCH", t, { name: "Renamed" }],
      ["DELETE", t],
      ["POST", `${t}/invite`],
      ["DELETE", `${t}/invite`],
      ["DELETE", `${t}/members/${owner.id}`],
      ["POST", `${t}/members/${member.id}/make-owner`],
      ["PATCH", `${t}/rooms/${roomId}`, { archived: true }],
      ["PATCH", `${t}/rooms/${roomId}`, { name: "Renamed", archived: true }],
      ["DELETE", `${t}/rooms/${roomId}`],
    ];
    for (const [method, path, body] of cases) {
      const err = await member.error(method, path, body, 403);
      expect(err.error.code, `${method} ${path}`).toBe("forbidden");
    }
    const detail = await owner.json<TeamDetailDto>("GET", t);
    expect(detail.name).toBe("Platform");
    expect(detail.role).toBe("owner");
    expect(detail.rooms.map((r) => r.name)).toEqual(["General"]);
  });
});

describe("invite links", () => {
  it("previews without joining, then joins on accept", async () => {
    const owner = await signUp();
    const joiner = await signUp("Jo Iner");
    const { team, invite } = await createTeam(owner, "Payments");
    const preview = await joiner.json<InvitePreviewDto>("POST", "/api/invites/preview", {
      token: invite.token,
    });
    expect(preview).toEqual({
      teamId: team.id,
      teamName: "Payments",
      memberCount: 1,
      alreadyMember: false,
    });
    await joiner.error("GET", `/api/teams/${team.id}`, undefined, 404);

    expect(await join(joiner, invite.token)).toEqual({ teamId: team.id, joined: true });
    const detail = await joiner.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    expect(detail.role).toBe("member");
    expect(detail.members.map((m) => m.name)).toContain("Jo Iner");

    // The link is reusable; joining again is a no-op.
    expect(await join(joiner, invite.token)).toEqual({ teamId: team.id, joined: false });
    const again = await joiner.json<InvitePreviewDto>("POST", "/api/invites/preview", {
      token: invite.token,
    });
    expect(again).toMatchObject({ memberCount: 2, alreadyMember: true });
    const third = await signUp();
    expect((await join(third, invite.token)).joined).toBe(true);
  });

  it("never joins on GET", async () => {
    const owner = await signUp();
    const joiner = await signUp();
    const { team, invite } = await createTeam(owner);
    await joiner.error("GET", `/api/invites/accept?token=${invite.token}`, undefined, 404);
    await joiner.error("GET", `/api/invites/${invite.token}`, undefined, 404);
    await joiner.error("GET", `/api/teams/${team.id}`, undefined, 404);
  });

  it("refuses unknown and malformed tokens", async () => {
    const joiner = await signUp();
    for (const token of ["A".repeat(43), "short", "has spaces in it, definitely not ok", 42, ""]) {
      await joiner.error("POST", "/api/invites/accept", { token }, 404);
      await joiner.error("POST", "/api/invites/preview", { token }, 404);
    }
  });

  it("regenerating invalidates the old link", async () => {
    const owner = await signUp();
    const { team, invite: old } = await createTeam(owner);
    const fresh = await owner.json<InviteDto>("POST", `/api/teams/${team.id}/invite`, {}, 201);
    expect(fresh.token).not.toBe(old.token);

    const late = await signUp();
    await late.error("POST", "/api/invites/accept", { token: old.token }, 404);
    await late.error("POST", "/api/invites/preview", { token: old.token }, 404);
    expect((await join(late, fresh.token)).joined).toBe(true);
    // Everyone in the team now sees the new link
    for (const client of [owner, late]) {
      expect((await client.json<TeamDetailDto>("GET", `/api/teams/${team.id}`)).invite).toEqual(
        fresh,
      );
    }
  });

  it("every member sees the current link; only the owner can change it", async () => {
    const { owner, member, team, invite } = await teamWithMember();
    const seen = await member.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    expect(seen.role).toBe("member");
    expect(seen.invite).toEqual(invite);
    // The link a member shares works
    const friend = await signUp();
    expect((await join(friend, seen.invite?.token ?? "")).joined).toBe(true);

    await member.error("POST", `/api/teams/${team.id}/invite`, {}, 403);
    await member.error("DELETE", `/api/teams/${team.id}/invite`, undefined, 403);
    expect((await owner.json<TeamDetailDto>("GET", `/api/teams/${team.id}`)).invite).toEqual(
      invite,
    );
  });

  it("turning the link off stops it working", async () => {
    const owner = await signUp();
    const { team, invite } = await createTeam(owner);
    await owner.json("DELETE", `/api/teams/${team.id}/invite`, undefined, 204);
    expect((await owner.json<TeamDetailDto>("GET", `/api/teams/${team.id}`)).invite).toBeNull();
    const late = await signUp();
    await late.error("POST", "/api/invites/accept", { token: invite.token }, 404);
  });
});

describe("owner actions", () => {
  it("renames the team", async () => {
    const { owner, member, team } = await teamWithMember();
    await owner.json("PATCH", `/api/teams/${team.id}`, { name: "Core" });
    const list = await member.json<TeamSummaryDto[]>("GET", "/api/teams");
    expect(list.find((t) => t.id === team.id)?.name).toBe("Core");
  });

  it("removes a member, who then loses access", async () => {
    const { owner, member, team, session } = await teamWithMember();
    await owner.error("DELETE", `/api/teams/${team.id}/members/${owner.id}`, undefined, 400);
    await owner.json("DELETE", `/api/teams/${team.id}/members/${member.id}`, undefined, 204);
    await member.error("GET", `/api/teams/${team.id}`, undefined, 404);
    await member.error("GET", `/api/teams/${team.id}/sessions/${session.id}`, undefined, 404);
    await owner.error("DELETE", `/api/teams/${team.id}/members/${member.id}`, undefined, 404);
    const detail = await owner.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    expect(detail.members.map((m) => m.userId)).toEqual([owner.id]);
  });

  it("hands ownership to a member", async () => {
    const { owner, member, team } = await teamWithMember();
    const outsider = await signUp();
    await owner.error(
      "POST",
      `/api/teams/${team.id}/members/${outsider.id}/make-owner`,
      undefined,
      404,
    );
    await owner.error("POST", `/api/teams/${team.id}/members/${owner.id}/make-owner`, {}, 400);
    const after = await owner.json<TeamDetailDto>(
      "POST",
      `/api/teams/${team.id}/members/${member.id}/make-owner`,
    );
    expect(after.role).toBe("admin");
    expect(after.members.find((m) => m.userId === member.id)?.role).toBe("owner");
    expect(after.members.filter((m) => m.role === "owner")).toHaveLength(1);
    // The old owner is an admin now; the new one can do owner things.
    await owner.error("DELETE", `/api/teams/${team.id}`, undefined, 403);
    await member.json("PATCH", `/api/teams/${team.id}`, { name: "Yes" });
  });

  it("deletes the team and everything in it", async () => {
    const { owner, member, team, invite } = await teamWithMember();
    await owner.json("DELETE", `/api/teams/${team.id}`, undefined, 204);
    await member.error("GET", `/api/teams/${team.id}`, undefined, 404);
    expect(await member.json<TeamSummaryDto[]>("GET", "/api/teams")).toEqual([]);
    const late = await signUp();
    await late.error("POST", "/api/invites/accept", { token: invite.token }, 404);
    for (const table of ["team_members", "team_invites", "team_rooms", "team_sessions"]) {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE team_id = ?`)
        .bind(team.id)
        .first<{ n: number }>();
      expect(row?.n, table).toBe(0);
    }
  });
});

describe("leaving", () => {
  it("a member can leave", async () => {
    const { member, team } = await teamWithMember();
    await member.json("POST", `/api/teams/${team.id}/leave`, {}, 204);
    await member.error("GET", `/api/teams/${team.id}`, undefined, 404);
  });

  it("the owner can't leave while others remain", async () => {
    const { owner, team } = await teamWithMember();
    const err = await owner.error("POST", `/api/teams/${team.id}/leave`, {}, 409);
    expect(err.error.code).toBe("conflict");
    expect((await owner.json<TeamDetailDto>("GET", `/api/teams/${team.id}`)).role).toBe("owner");
  });

  it("the owner leaving last deletes the team", async () => {
    const owner = await signUp();
    const { team } = await createTeam(owner);
    await startSession(owner, team.id, generalOf(team));
    await owner.json("POST", `/api/teams/${team.id}/leave`, {}, 204);
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM teams WHERE id = ?")
      .bind(team.id)
      .first<{ n: number }>();
    expect(row?.n).toBe(0);
  });

  it("the owner can leave after handing over ownership", async () => {
    const { owner, member, team } = await teamWithMember();
    await owner.json("POST", `/api/teams/${team.id}/members/${member.id}/make-owner`);
    await owner.json("POST", `/api/teams/${team.id}/leave`, {}, 204);
    await owner.error("GET", `/api/teams/${team.id}`, undefined, 404);
    const detail = await member.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    expect(detail.members).toEqual([expect.objectContaining({ userId: member.id, role: "owner" })]);
  });

  it("someone who left can come back through the invite link", async () => {
    const { member, team, invite } = await teamWithMember();
    await member.json("POST", `/api/teams/${team.id}/leave`, {}, 204);
    expect(await join(member, invite.token)).toEqual({ teamId: team.id, joined: true });
    expect((await member.json<TeamDetailDto>("GET", `/api/teams/${team.id}`)).role).toBe("member");
  });
});

describe("team sessions", () => {
  it("any member starts, ends and resumes a session in a room", async () => {
    const { owner, member, team, session, roomId } = await teamWithMember();
    expect(session).toMatchObject({
      teamId: team.id,
      roomId,
      name: "Sprint 42 refinement",
      channel: `t-${session.id}`,
      createdBy: owner.id,
      createdByName: "Olive Owner",
      closedAt: null,
    });
    const t = `/api/teams/${team.id}`;
    let detail = await owner.json<TeamDetailDto>("GET", t);
    expect(detail.rooms[0]?.liveSession).toMatchObject({ id: session.id, participants: 0 });
    expect(detail.openSessions.map((s) => s.id)).toEqual([session.id]);
    expect((await owner.json<TeamSummaryDto[]>("GET", "/api/teams"))[0]?.liveSessionCount).toBe(1);

    const closed = await member.json<TeamSessionDetailDto>(
      "POST",
      `${t}/sessions/${session.id}/close`,
    );
    expect(closed.session).toMatchObject({ closedBy: member.id, closedByName: "Max Member" });
    expect(closed.session.closedAt).toEqual(expect.any(Number));
    // Ending twice keeps the first end.
    const twice = await owner.json<TeamSessionDetailDto>(
      "POST",
      `${t}/sessions/${session.id}/close`,
    );
    expect(twice.session.closedBy).toBe(member.id);

    detail = await owner.json<TeamDetailDto>("GET", t);
    expect(detail.rooms[0]).toMatchObject({
      liveSession: null,
      sessionCount: 1,
      lastSessionAt: closed.session.closedAt,
    });
    expect(detail.closedSessions.map((s) => s.id)).toEqual([session.id]);
    expect((await owner.json<TeamSummaryDto[]>("GET", "/api/teams"))[0]?.liveSessionCount).toBe(0);

    const reopened = await member.json<TeamSessionDetailDto>(
      "POST",
      `${t}/sessions/${session.id}/reopen`,
    );
    expect(reopened.session).toMatchObject({ closedAt: null, closedBy: null });
    detail = await member.json<TeamDetailDto>("GET", t);
    expect(detail.rooms[0]?.liveSession?.id).toBe(session.id);
    expect(detail.closedSessions).toEqual([]);
  });

  it("returns a session with its team and room", async () => {
    const { member, team, session, roomId } = await teamWithMember();
    const got = await member.json<TeamSessionDetailDto>(
      "GET",
      `/api/teams/${team.id}/sessions/${session.id}`,
    );
    expect(got).toEqual({
      team: { id: team.id, name: "Platform" },
      role: "member",
      room: { id: roomId, name: "General" },
      session: expect.objectContaining({ id: session.id, channel: `t-${session.id}`, roomId }),
    });
  });

  it("the old create-session endpoint is gone (410) for stale tabs", async () => {
    const { member, team } = await teamWithMember();
    const err = await member.error("POST", `/api/teams/${team.id}/sessions`, { name: "X" }, 410);
    expect(err.error).toEqual({ code: "gone", message: "Reload the page" });
  });

  it("uses the request origin check on session writes too", async () => {
    const { member, team, roomId } = await teamWithMember();
    const res = await member.request(
      "POST",
      `/api/teams/${team.id}/rooms/${roomId}/sessions`,
      { name: "X" },
      { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" },
    );
    expect(res.status).toBe(403);
  });
});

/*
 * Races between two requests. A route reads the caller's role first and writes afterwards; the
 * writes (the store functions below) must hold on their own when another request commits in
 * between. Each test makes the other request's change first, then runs the write the stale
 * request would run.
 */
describe("concurrent changes", () => {
  const roleOf = (teamId: string, userId: string) => store.memberRole(env.DB, teamId, userId);

  it("a leave that read 'member' doesn't remove someone who just became owner", async () => {
    const { owner, member, team } = await teamWithMember();
    await owner.json("POST", `/api/teams/${team.id}/members/${member.id}/make-owner`);
    // The member's leave request, which saw role = member before the transfer:
    expect(await store.removeMember(env.DB, team.id, member.id)).toBe(false);
    expect(await roleOf(team.id, member.id)).toBe("owner");
    // Their leave now, with the new role, is refused like any owner's
    await member.error("POST", `/api/teams/${team.id}/leave`, {}, 409);
  });

  it("an owner's removal doesn't remove the member they just made owner", async () => {
    const { owner, member, team } = await teamWithMember();
    await owner.json("POST", `/api/teams/${team.id}/members/${member.id}/make-owner`);
    // The removal from another tab, which saw the caller as owner and the target as member:
    expect(await store.removeMember(env.DB, team.id, member.id, owner.id)).toBe(false);
    expect(await roleOf(team.id, member.id)).toBe("owner");
    expect(await roleOf(team.id, owner.id)).toBe("admin");
  });

  it("a removal of an admin needs the caller to still be owner or admin", async () => {
    const { owner, member, team, invite } = await teamWithMember();
    const third = await signUp();
    await join(third, invite.token);
    await owner.json("POST", `/api/teams/${team.id}/members/${third.id}/make-admin`);
    await owner.json("POST", `/api/teams/${team.id}/members/${member.id}/make-owner`);
    // The old owner is an admin now; once the new owner demotes them, their removal is a no-op
    await member.json("POST", `/api/teams/${team.id}/members/${owner.id}/remove-admin`);
    expect(await store.removeMember(env.DB, team.id, third.id, owner.id)).toBe(false);
    expect(await roleOf(team.id, third.id)).toBe("admin");
    expect(await store.removeMember(env.DB, team.id, third.id, member.id)).toBe(true);
  });

  it("the last owner's leave doesn't delete a team someone just joined", async () => {
    const owner = await signUp();
    const { team, invite } = await createTeam(owner);
    const { session } = await startSession(owner, team.id, generalOf(team));
    // The owner's leave saw one member; then someone accepts the invite:
    const late = await signUp();
    expect(await join(late, invite.token)).toEqual({ teamId: team.id, joined: true });
    expect(await store.deleteTeam(env.DB, team.id, owner.id, { onlyIfSoleMember: true })).toEqual({
      deleted: false,
      openSessionIds: [],
      roomIds: [],
    });
    expect((await late.json<TeamDetailDto>("GET", `/api/teams/${team.id}`)).role).toBe("member");
    // Alone, it goes, and reports the sessions that were open
    await owner.json("DELETE", `/api/teams/${team.id}/members/${late.id}`, undefined, 204);
    expect(await store.deleteTeam(env.DB, team.id, owner.id, { onlyIfSoleMember: true })).toEqual({
      deleted: true,
      openSessionIds: [session.id],
      roomIds: [generalOf(team)],
    });
  });

  it("deleting needs the caller to still be owner", async () => {
    const { owner, member, team } = await teamWithMember();
    await owner.json("POST", `/api/teams/${team.id}/members/${member.id}/make-owner`);
    expect((await store.deleteTeam(env.DB, team.id, owner.id)).deleted).toBe(false);
    await member.json("GET", `/api/teams/${team.id}`);
  });

  it("accepting an invite whose team was just deleted adds nothing and doesn't throw", async () => {
    const owner = await signUp();
    const { team, invite } = await createTeam(owner);
    // The accept found the team by its invite; then the owner deleted it:
    await owner.json("DELETE", `/api/teams/${team.id}`, undefined, 204);
    const late = await signUp();
    expect(await store.addMemberByInvite(env.DB, team.id, invite.token, late.id, Date.now())).toBe(
      false,
    );
    expect(await roleOf(team.id, late.id)).toBeNull();
    await late.error("POST", "/api/invites/accept", { token: invite.token }, 404);
  });

  it("accepting an invite that was just regenerated adds nothing", async () => {
    const owner = await signUp();
    const { team, invite } = await createTeam(owner);
    await owner.json<InviteDto>("POST", `/api/teams/${team.id}/invite`, {}, 201);
    const late = await signUp();
    expect(await store.addMemberByInvite(env.DB, team.id, invite.token, late.id, Date.now())).toBe(
      false,
    );
    expect(await roleOf(team.id, late.id)).toBeNull();
  });
});
