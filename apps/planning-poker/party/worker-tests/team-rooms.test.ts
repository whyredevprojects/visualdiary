import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  type CreateTeamResponse,
  ID_PATTERN,
  LIMITS,
  type SessionPageDto,
  type StartSessionResponse,
  type TeamDetailDto,
  type TeamRoomDetailDto,
  type TeamRoomDto,
  type TeamSessionDetailDto,
} from "../../src/app/shared/team-api";
import * as store from "../api/store";
import { signUp, type TestClient } from "./helpers";

/*
 * Team rooms: the room endpoints, one live session per room, the history, the store functions
 * the lobby uses, and the 0002/0003 backfill. What the lobbies see after each write is tested
 * end to end in lobby.test.ts.
 */

async function teamWithMember() {
  const owner = await signUp("Olive Owner");
  const member = await signUp("Max Member");
  const { team, invite } = await owner.json<CreateTeamResponse>(
    "POST",
    "/api/teams",
    { name: "Payments" },
    201,
  );
  await member.json("POST", "/api/invites/accept", { token: invite.token });
  const general = team.rooms[0]?.id ?? "";
  const t = `/api/teams/${team.id}`;
  return { owner, member, team, general, t };
}

const createRoom = (client: TestClient, t: string, name: string) =>
  client.json<TeamRoomDto>("POST", `${t}/rooms`, { name }, 201);

const start = (client: TestClient, t: string, roomId: string, body: unknown = {}, status = 201) =>
  client.json<StartSessionResponse>("POST", `${t}/rooms/${roomId}/sessions`, body, status);

const end = (client: TestClient, t: string, sessionId: string) =>
  client.json<TeamSessionDetailDto>("POST", `${t}/sessions/${sessionId}/close`);

const detail = (client: TestClient, t: string) => client.json<TeamDetailDto>("GET", t);

describe("rooms", () => {
  it("any member creates a room; the list is by name, case-insensitive", async () => {
    const { member, team, t } = await teamWithMember();
    const room = await createRoom(member, t, "  ledger   (Priya) ");
    expect(room).toEqual({
      id: expect.stringMatching(ID_PATTERN),
      teamId: team.id,
      name: "ledger (Priya)",
      createdAt: expect.any(Number),
      archivedAt: null,
      liveSession: null,
      present: 0,
      sessionCount: 0,
      lastSessionAt: null,
    });
    await createRoom(member, t, "Checkout");
    const got = await detail(member, t);
    expect(got.rooms.map((r) => r.name)).toEqual(["Checkout", "General", "ledger (Priya)"]);
    expect(got.rooms.map((r) => r.present)).toEqual([0, 0, 0]);
  });

  it("validates names and refuses a clash among active rooms (409 name_taken)", async () => {
    const { member, t } = await teamWithMember();
    for (const body of [{}, { name: " " }, { name: "x".repeat(41) }, { name: 1 }]) {
      const err = await member.error("POST", `${t}/rooms`, body, 400);
      expect(err.error.fields?.["name"]).toBeDefined();
    }
    const err = await member.error("POST", `${t}/rooms`, { name: "general" }, 409);
    expect(err.error).toEqual({
      code: "name_taken",
      message: "There's already a room called general",
      fields: { name: "There's already a room called general" },
    });
  });

  it("allows at most LIMITS.roomsPerTeam active rooms (409 room_limit)", async () => {
    const { owner, member, team, t } = await teamWithMember();
    const insert = env.DB.prepare(
      "INSERT INTO team_rooms (id, team_id, name, created_by, created_at) VALUES (?, ?, ?, ?, 1)",
    );
    await env.DB.batch(
      Array.from({ length: LIMITS.roomsPerTeam - 1 }, (_, i) =>
        insert.bind(crypto.randomUUID(), team.id, `Room ${i}`, owner.id),
      ),
    );
    const err = await member.error("POST", `${t}/rooms`, { name: "One more" }, 409);
    expect(err.error.code).toBe("room_limit");
    const victim = (await detail(owner, t)).rooms.find((r) => r.name === "Room 0");
    await owner.json("PATCH", `${t}/rooms/${victim?.id}`, { archived: true });
    await createRoom(member, t, "One more");
    // Unarchiving would go over the limit now
    const again = await owner.error("PATCH", `${t}/rooms/${victim?.id}`, { archived: false }, 409);
    expect(again.error.code).toBe("room_limit");
  });

  it("any member renames a room", async () => {
    const { member, general, t } = await teamWithMember();
    await createRoom(member, t, "Checkout");
    const renamed = await member.json<TeamRoomDto>("PATCH", `${t}/rooms/${general}`, {
      name: "Everything else",
    });
    expect(renamed).toMatchObject({ id: general, name: "Everything else", present: 0 });
    // A change of case of its own name is fine; another room's name is not
    await member.json("PATCH", `${t}/rooms/${general}`, { name: "EVERYTHING ELSE" });
    const err = await member.error("PATCH", `${t}/rooms/${general}`, { name: "checkout" }, 409);
    expect(err.error.code).toBe("name_taken");
    await member.error("PATCH", `${t}/rooms/${general}`, {}, 400);
    await member.error("PATCH", `${t}/rooms/${general}`, { archived: "yes" }, 400);
  });

  it("the owner archives a room: its live session ends", async () => {
    const { owner, member, general, t } = await teamWithMember();
    const { session } = await start(member, t, general);
    const archived = await owner.json<TeamRoomDto>("PATCH", `${t}/rooms/${general}`, {
      archived: true,
    });
    expect(archived).toMatchObject({ archivedAt: expect.any(Number), liveSession: null });
    expect(archived.present).toBeNull();
    expect(archived.sessionCount).toBe(1);
    const ended = await member.json<TeamSessionDetailDto>("GET", `${t}/sessions/${session.id}`);
    expect(ended.session).toMatchObject({ closedBy: null, closedAt: archived.archivedAt });

    const got = await detail(member, t);
    expect(got.rooms).toEqual([]);
    expect(got.archivedRooms.map((r) => [r.id, r.liveSession, r.present])).toEqual([
      [general, null, null],
    ]);
    // History stays readable; nothing starts or resumes there
    const room = await member.json<TeamRoomDetailDto>("GET", `${t}/rooms/${general}`);
    expect(room.history.sessions.map((s) => s.id)).toEqual([session.id]);
    expect((await start(member, t, general, {}, 409)) as unknown).toMatchObject({
      error: { code: "room_archived" },
    });
    const resume = await member.error("POST", `${t}/sessions/${session.id}/reopen`, {}, 409);
    expect(resume.error.code).toBe("room_archived");
    // Archiving twice is fine; an archived room can still be renamed
    await owner.json("PATCH", `${t}/rooms/${general}`, { archived: true });
    await member.json("PATCH", `${t}/rooms/${general}`, { name: "Old general" });
  });

  it("unarchiving refuses a name an active room took meanwhile", async () => {
    const { owner, member, general, t } = await teamWithMember();
    await owner.json("PATCH", `${t}/rooms/${general}`, { archived: true });
    await createRoom(member, t, "GENERAL");
    const err = await owner.error("PATCH", `${t}/rooms/${general}`, { archived: false }, 409);
    expect(err.error).toMatchObject({
      code: "name_taken",
      message: "Rename the other General first",
    });
    // Renaming and unarchiving in one request works
    const back = await owner.json<TeamRoomDto>("PATCH", `${t}/rooms/${general}`, {
      name: "General (old)",
      archived: false,
    });
    expect(back).toMatchObject({ name: "General (old)", archivedAt: null });
  });

  it("the owner deletes a room with its sessions", async () => {
    const { owner, member, general, team, t } = await teamWithMember();
    const { session } = await start(member, t, general);
    await owner.json("DELETE", `${t}/rooms/${general}`, undefined, 204);
    await member.error("GET", `${t}/rooms/${general}`, undefined, 404);
    await member.error("GET", `${t}/sessions/${session.id}`, undefined, 404);
    await owner.error("DELETE", `${t}/rooms/${general}`, undefined, 404);
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM team_sessions WHERE team_id = ?")
      .bind(team.id)
      .first<{ n: number }>();
    expect(left?.n).toBe(0);
    // No rooms is a valid state
    expect((await detail(member, t)).rooms).toEqual([]);
  });

  it("returns the room with its live session and the first page of its history", async () => {
    const { owner, member, team, general, t } = await teamWithMember();
    const first = await start(member, t, general, { name: "First" });
    await end(owner, t, first.session.id);
    const live = await start(owner, t, general, { name: "Second" });
    const got = await member.json<TeamRoomDetailDto>("GET", `${t}/rooms/${general}`);
    expect(got).toEqual({
      team: { id: team.id, name: "Payments" },
      role: "member",
      room: expect.objectContaining({
        id: general,
        name: "General",
        present: 0,
        sessionCount: 1,
        liveSession: expect.objectContaining({ id: live.session.id, name: "Second" }),
      }),
      history: {
        sessions: [
          expect.objectContaining({
            id: first.session.id,
            createdByName: "Max Member",
            closedByName: "Olive Owner",
          }),
        ],
        nextBefore: null,
      },
    });
  });
});

describe("sessions in a room", () => {
  it("starts with the room's name by default; one live session per room", async () => {
    const { owner, member, general, t } = await teamWithMember();
    const first = await start(member, t, general, { name: "  " });
    expect(first).toMatchObject({ started: true, session: { name: "General", roomId: general } });
    // A second start joins the live one (200)
    const second = await start(owner, t, general, { name: "Other" }, 200);
    expect(second).toMatchObject({ started: false, session: { id: first.session.id } });
    // Another room is independent; an empty body is fine too
    const other = await createRoom(member, t, "Checkout");
    const res = await member.request("POST", `${t}/rooms/${other.id}/sessions`);
    expect(res.status).toBe(201);
  });

  it("two simultaneous starts make one session", async () => {
    const { owner, member, general, t } = await teamWithMember();
    const [a, b] = await Promise.all([
      owner.request("POST", `${t}/rooms/${general}/sessions`, { name: "A" }),
      member.request("POST", `${t}/rooms/${general}/sessions`, { name: "B" }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    const [ra, rb] = (await Promise.all([a.json(), b.json()])) as StartSessionResponse[];
    expect(ra?.session.id).toBe(rb?.session.id);
  });

  it("resuming needs the room free", async () => {
    const { owner, member, general, t } = await teamWithMember();
    const first = await start(member, t, general);
    await end(owner, t, first.session.id);
    const second = await start(member, t, general);
    const busy = await member.error("POST", `${t}/sessions/${first.session.id}/reopen`, {}, 409);
    expect(busy.error).toEqual({
      code: "room_busy",
      message: "A session is already running in this room.",
    });
    await end(member, t, second.session.id);
    const resumed = await member.json<TeamSessionDetailDto>(
      "POST",
      `${t}/sessions/${first.session.id}/reopen`,
    );
    expect(resumed.session).toMatchObject({ id: first.session.id, closedAt: null });
    // Resuming the live session again is a no-op
    await member.json("POST", `${t}/sessions/${first.session.id}/reopen`);
  });

  it("pages the history by closedAt, without splitting sessions that ended together", async () => {
    const { owner, team, general, t } = await teamWithMember();
    // 45 ended sessions; #18–#21 (0-based, newest first) ended in the same millisecond.
    const closedAt = (i: number) => 100_000 - (i >= 18 && i <= 21 ? 18 : i) * 10;
    const insert = env.DB.prepare(
      `INSERT INTO team_sessions (id, team_id, room_id, name, created_by, created_at, closed_at,
         closed_by) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    );
    await env.DB.batch(
      Array.from({ length: 45 }, (_, i) =>
        insert.bind(
          crypto.randomUUID(),
          team.id,
          general,
          `S${i}`,
          owner.id,
          closedAt(i),
          owner.id,
        ),
      ),
    );
    const seen: string[] = [];
    let before: number | null = null;
    const sizes: number[] = [];
    do {
      const query: string = before === null ? "" : `?before=${before}`;
      const page: SessionPageDto = await owner.json<SessionPageDto>(
        "GET",
        `${t}/rooms/${general}/sessions${query}`,
      );
      sizes.push(page.sessions.length);
      seen.push(...page.sessions.map((s) => s.name));
      before = page.nextBefore;
    } while (before !== null);
    expect(sizes).toEqual([18, 20, 7]);
    expect(new Set(seen).size).toBe(45);
    expect(seen.slice(0, 18)).toEqual(Array.from({ length: 18 }, (_, i) => `S${i}`));
    await owner.error("GET", `${t}/rooms/${general}/sessions?before=abc`, undefined, 400);
  });

  it("leaves sessions without a room (written by the old Worker) out", async () => {
    const { owner, team, t } = await teamWithMember();
    const id = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO team_sessions (id, team_id, name, created_by, created_at)
       VALUES (?, ?, 'Loose', ?, 1)`,
    )
      .bind(id, team.id, owner.id)
      .run();
    await owner.error("GET", `${t}/sessions/${id}`, undefined, 404);
    expect((await detail(owner, t)).openSessions).toEqual([]);
    expect(await store.roomAccess(env.DB, id, owner.id)).toBeNull();
  });
});

describe("store functions for the lobby", () => {
  it("lobbyAccess reports the room, membership, the live and the last ended session", async () => {
    const { owner, member, team, general, t } = await teamWithMember();
    const outsider = await signUp();
    expect(await store.lobbyAccess(env.DB, crypto.randomUUID(), owner.id)).toBeNull();
    expect(await store.lobbyAccess(env.DB, general, outsider.id)).toEqual({
      teamId: team.id,
      member: false,
      archived: false,
      room: { id: general, name: "General" },
      liveSession: null,
      lastEnded: null,
    });
    const { session } = await start(member, t, general);
    const live = await store.lobbyAccess(env.DB, general, member.id);
    expect(live).toMatchObject({ member: true, liveSession: { id: session.id }, lastEnded: null });
    await end(owner, t, session.id);
    const after = await store.lobbyAccess(env.DB, general, member.id);
    expect(after).toMatchObject({
      liveSession: null,
      lastEnded: { id: session.id, closed_by: owner.id, room_id: general },
    });
    await owner.json("PATCH", `${t}/rooms/${general}`, { archived: true });
    expect(await store.lobbyAccess(env.DB, general, member.id)).toMatchObject({
      archived: true,
      liveSession: null,
    });
  });

  it("endSessionIfLive ends a live session once", async () => {
    const { member, general, t } = await teamWithMember();
    const { session } = await start(member, t, general);
    expect(await store.endSessionIfLive(env.DB, session.id, null, 1234)).toBe(true);
    expect(await store.endSessionIfLive(env.DB, session.id, member.id, 5678)).toBe(false);
    expect(await store.endSessionIfLive(env.DB, crypto.randomUUID(), null, 1)).toBe(false);
    const got = await member.json<TeamSessionDetailDto>("GET", `${t}/sessions/${session.id}`);
    expect(got.session).toMatchObject({ closedAt: 1234, closedBy: null });
  });
});

/** The statements of a migration file, without comment lines. */
function statements(name: string): string[] {
  const migration = (env.TEST_MIGRATIONS ?? []).find((m) => m.name === name);
  if (!migration) throw new Error(`No migration ${name}`);
  return migration.queries
    .map((q) =>
      q
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n")
        .trim(),
    )
    .filter((q) => q.length > 0);
}

async function run(queries: string[]): Promise<void> {
  await env.DB.batch(queries.map((q) => env.DB.prepare(q)));
}

describe("rooms migration backfill", () => {
  /** A team as the pre-rooms Worker left it: no room, loose sessions (room_id NULL). */
  async function legacyTeam(open: number, closed: number) {
    const teamId = crypto.randomUUID();
    const owner = crypto.randomUUID();
    const insert = env.DB.prepare(
      `INSERT INTO team_sessions (id, team_id, name, created_by, created_at, closed_at, closed_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO teams (id, name, created_by, created_at) VALUES (?, 'Old', ?, 7)",
      ).bind(teamId, owner),
      ...Array.from({ length: open }, (_, i) =>
        insert.bind(crypto.randomUUID(), teamId, `Open ${i}`, owner, 100 + i, null, null),
      ),
      ...Array.from({ length: closed }, (_, i) =>
        insert.bind(crypto.randomUUID(), teamId, `Closed ${i}`, owner, 10 + i, 50 + i, owner),
      ),
    ]);
    return { teamId, owner };
  }

  const roomsOf = (teamId: string) =>
    env.DB.prepare("SELECT id, name, created_by, created_at FROM team_rooms WHERE team_id = ?")
      .bind(teamId)
      .all<{ id: string; name: string; created_by: string; created_at: number }>()
      .then((r) => r.results);

  const sessionsOf = (teamId: string) =>
    env.DB.prepare(
      "SELECT name, room_id, closed_at, closed_by FROM team_sessions WHERE team_id = ? ORDER BY name",
    )
      .bind(teamId)
      .all<{
        name: string;
        room_id: string | null;
        closed_at: number | null;
        closed_by: string | null;
      }>()
      .then((r) => r.results);

  it("0002: a General room per team, sessions moved in, one live per room", async () => {
    const backfill = statements("0002_rooms.sql").filter((q) => /^(INSERT|UPDATE)/i.test(q));
    const index = statements("0002_rooms.sql").filter((q) => /^CREATE UNIQUE INDEX/i.test(q));
    expect(backfill).toHaveLength(3);
    expect(index).toHaveLength(1);
    const { teamId, owner } = await legacyTeam(3, 2);
    const empty = await legacyTeam(0, 0);
    // The data as it was before the index existed
    await env.DB.prepare("DROP INDEX team_sessions_one_live").run();
    try {
      await run(backfill);
      await run(backfill); // idempotent
    } finally {
      await run(index);
    }
    const [general] = await roomsOf(teamId);
    expect(general).toEqual({
      id: expect.stringMatching(ID_PATTERN),
      name: "General",
      created_by: owner,
      created_at: 7,
    });
    expect(await roomsOf(empty.teamId)).toHaveLength(1);
    const sessions = await sessionsOf(teamId);
    expect(sessions.every((s) => s.room_id === general?.id)).toBe(true);
    const byName = new Map(sessions.map((s) => [s.name, s]));
    // The newest open one stays live; the others ended automatically, at distinct times
    expect(byName.get("Open 2")).toMatchObject({ closed_at: null, closed_by: null });
    const ended = [byName.get("Open 0"), byName.get("Open 1")];
    expect(ended.every((s) => s?.closed_by === null && typeof s?.closed_at === "number")).toBe(
      true,
    );
    expect(ended[0]?.closed_at).toBeLessThan(ended[1]?.closed_at ?? 0);
    expect(byName.get("Closed 0")).toMatchObject({ closed_at: 50, closed_by: owner });
  });

  it("0003: repeats the backfill with the unique index in place", async () => {
    const backfill = statements("0003_rooms_backfill.sql");
    // A team the old Worker created without a room, with two open loose sessions
    const fresh = await legacyTeam(2, 1);
    // A team that has its General room with a live session, plus a loose open one
    const owner = await signUp();
    const { team } = await owner.json<CreateTeamResponse>("POST", "/api/teams", { name: "X" }, 201);
    const general = team.rooms[0]?.id ?? "";
    const { session } = await start(owner, `/api/teams/${team.id}`, general);
    await env.DB.prepare(
      `INSERT INTO team_sessions (id, team_id, name, created_by, created_at)
       VALUES (?, ?, 'Loose', ?, ?)`,
    )
      .bind(crypto.randomUUID(), team.id, owner.id, Date.now() + 1000)
      .run();

    await run(backfill);
    await run(backfill); // idempotent

    const [room] = await roomsOf(fresh.teamId);
    const sessions = await sessionsOf(fresh.teamId);
    expect(sessions.every((s) => s.room_id === room?.id)).toBe(true);
    expect(sessions.filter((s) => s.closed_at === null).map((s) => s.name)).toEqual(["Open 1"]);

    const mine = await sessionsOf(team.id);
    expect(mine.every((s) => s.room_id === general)).toBe(true);
    expect(mine.find((s) => s.name === "Loose")).toMatchObject({ closed_by: null });
    expect(mine.find((s) => s.closed_at === null)?.name).toBe(session.name);
  });
});
