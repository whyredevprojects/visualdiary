import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { type LobbyState, parseLobbyState } from "../../src/app/shared/lobby-protocol";
import {
  CLOSE_CODES,
  type CreateTeamResponse,
  LOBBY_PARTY,
  lobbyChannelName,
  type StartSessionResponse,
  type TeamDetailDto,
  type TeamRoomDto,
} from "../../src/app/shared/team-api";
import { refreshLobby } from "../api/rooms";
import { LOBBY_EMPTY_TIMEOUT_MS, USER_NAME_HEADER } from "../lobby";
import { USER_ID_HEADER } from "../server";
import {
  accept,
  anonymous,
  closedWithin,
  dispatch,
  ORIGIN,
  signUp,
  type TestClient,
} from "./helpers";

const lobbyStub = (roomId: string) => env.RoomLobby.getByName(lobbyChannelName(roomId));

/** Opens a lobby WebSocket as `client` through the Worker; returns the upgrade response. */
function connectLobby(
  client: TestClient,
  roomId: string,
  extra: Record<string, string> = {},
): Promise<Response> {
  return dispatch(
    new Request(`${ORIGIN}/parties/${LOBBY_PARTY}/${lobbyChannelName(roomId)}`, {
      headers: client.headers({ Upgrade: "websocket", ...extra }),
    }),
  );
}

/** An accepted lobby socket that records every state it receives. */
function openLobby(res: Response) {
  const ws = res.webSocket;
  if (res.status !== 101 || !ws) throw new Error(`Expected a WebSocket upgrade, got ${res.status}`);
  const states: LobbyState[] = [];
  const waiters: (() => void)[] = [];
  ws.addEventListener("message", (event) => {
    const state = typeof event.data === "string" ? parseLobbyState(event.data) : null;
    if (!state) throw new Error(`Malformed lobby frame: ${String(event.data)}`);
    states.push(state);
    for (const w of waiters.splice(0)) w();
  });
  const closed = new Promise<CloseEvent>((resolve) => {
    ws.addEventListener("close", (event) => resolve(event));
  });
  ws.accept();
  async function wait(pick: () => LobbyState | undefined, ms: number): Promise<LobbyState> {
    const deadline = Date.now() + ms;
    for (;;) {
      const found = pick();
      if (found) return found;
      const left = deadline - Date.now();
      if (left <= 0) {
        throw new Error(`No matching lobby state; got ${JSON.stringify(states.at(-1))}`);
      }
      await new Promise<void>((resolve) => {
        waiters.push(resolve);
        setTimeout(resolve, left);
      });
    }
  }
  return {
    ws,
    closed,
    states,
    /** Resolves with the first state (received so far or later) that matches. */
    until: (match: (s: LobbyState) => boolean, ms = 2000) => wait(() => states.find(match), ms),
    /** Resolves once the latest state received matches. */
    latest: (match: (s: LobbyState) => boolean, ms = 2000) =>
      wait(() => {
        const last = states.at(-1);
        return last && match(last) ? last : undefined;
      }, ms),
  };
}

async function expectClosed(socket: { closed: Promise<CloseEvent> }, code: number) {
  const event = await closedWithin(socket, 2000);
  expect(event).not.toBe("open");
  if (event !== "open") expect(event.code).toBe(code);
}

/** A team (owner + member) and its General room. */
async function setup() {
  const owner = await signUp("Olive Owner");
  const member = await signUp("Max Member");
  const { team, invite } = await owner.json<CreateTeamResponse>(
    "POST",
    "/api/teams",
    { name: "Platform" },
    201,
  );
  await member.json("POST", "/api/invites/accept", { token: invite.token });
  const room = team.rooms[0];
  if (!room) throw new Error("team has no General room");
  return { owner, member, teamId: team.id, roomId: room.id };
}

const startSession = (c: TestClient, teamId: string, roomId: string, name = "Sprint 42") =>
  c.json<StartSessionResponse>(
    "POST",
    `/api/teams/${teamId}/rooms/${roomId}/sessions`,
    { name },
    201,
  );

const endSession = (c: TestClient, teamId: string, sessionId: string) =>
  c.json("POST", `/api/teams/${teamId}/sessions/${sessionId}/close`);

const alarmAt = (roomId: string) =>
  runInDurableObject(lobbyStub(roomId), (_instance, state) => state.storage.getAlarm());

/** Waits for the lobby's alarm to be armed (or disarmed, with `armed` false). */
async function waitForAlarm(roomId: string, armed = true): Promise<number | null> {
  for (let i = 0; i < 100; i++) {
    const at = await alarmAt(roomId);
    if ((at !== null) === armed) return at;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`alarm never ${armed ? "armed" : "disarmed"}`);
}

/** Waits until the lobby counts nobody (a socket the client closed has reached the lobby). */
async function nobodyIn(roomId: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if ((await lobbyStub(roomId).presentCount()) === 0) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("the lobby still counts someone");
}

describe("lobby gate", () => {
  it("needs a signed-in user", async () => {
    const { owner, roomId } = await setup();
    expect((await connectLobby(anonymous(), roomId)).status).toBe(401);
    // A forged user id header doesn't stand in for a session.
    const forged = await connectLobby(anonymous(), roomId, { [USER_ID_HEADER]: owner.id });
    expect(forged.status).toBe(401);
  });

  it("is for team members only", async () => {
    const { roomId } = await setup();
    const outsider = await signUp();
    expect((await connectLobby(outsider, roomId)).status).toBe(404);
  });

  it("answers 404 for an unknown room and for malformed lobby names", async () => {
    const client = await signUp();
    expect((await connectLobby(client, crypto.randomUUID())).status).toBe(404);
    const bad = [
      `/parties/${LOBBY_PARTY}/r-not-a-uuid`,
      `/parties/${LOBBY_PARTY}/r-${crypto.randomUUID().toUpperCase()}`,
      `/parties/${LOBBY_PARTY}/t-${crypto.randomUUID()}`,
      `/parties/${LOBBY_PARTY}/planning-poker-ABC123`,
      `/parties/planning-poker/r-${crypto.randomUUID()}`,
      `/parties/${LOBBY_PARTY}/r-${crypto.randomUUID()}/extra`,
    ];
    for (const path of bad) {
      const res = await dispatch(
        new Request(`${ORIGIN}${path}`, { headers: client.headers({ Upgrade: "websocket" }) }),
      );
      expect(res.status, path).toBe(404);
    }
  });

  it("refuses cross-origin upgrades", async () => {
    const { member, roomId } = await setup();
    const res = await connectLobby(member, roomId, { Origin: "https://evil.example" });
    expect(res.status).toBe(403);
  });

  it("refuses archived rooms", async () => {
    const { owner, teamId, roomId } = await setup();
    await owner.json<TeamRoomDto>("PATCH", `/api/teams/${teamId}/rooms/${roomId}`, {
      archived: true,
    });
    expect((await connectLobby(owner, roomId)).status).toBe(404);
  });

  it("names people by their account, ignoring headers the client sends", async () => {
    const { member, roomId } = await setup();
    const socket = openLobby(
      await connectLobby(member, roomId, {
        [USER_NAME_HEADER]: "Mallory",
        [USER_ID_HEADER]: "someone-else",
      }),
    );
    const state = await socket.until(() => true);
    expect(state.present).toEqual([{ userId: member.id, name: "Max Member" }]);
    socket.ws.close();
  });
});

describe("lobby state", () => {
  it("is sent on connect: the room, no session, who is here", async () => {
    const { owner, roomId } = await setup();
    const socket = openLobby(await connectLobby(owner, roomId));
    const state = await socket.until(() => true);
    expect(state).toEqual({
      type: "state",
      room: { id: roomId, name: "General" },
      session: null,
      lastEnded: null,
      present: [{ userId: owner.id, name: "Olive Owner" }],
      presentCount: 1,
    });
    socket.ws.close();
  });

  it("lists each person once however many tabs, and tells others who arrived", async () => {
    const { owner, member, teamId, roomId } = await setup();
    const a = openLobby(await connectLobby(owner, roomId));
    await a.until(() => true);
    const b = openLobby(await connectLobby(member, roomId));
    const c = openLobby(await connectLobby(member, roomId)); // a second tab
    await a.until((s) => s.presentCount === 2);
    const latest = await c.until((s) => s.presentCount === 2);
    expect(latest.present.map((p) => p.userId).sort()).toEqual([owner.id, member.id].sort());
    expect(await lobbyStub(roomId).presentCount()).toBe(2);
    const detail = await owner.json<TeamDetailDto>("GET", `/api/teams/${teamId}`);
    expect(detail.rooms.find((r) => r.id === roomId)?.present).toBe(2);

    b.ws.close();
    c.ws.close();
    await a.latest((s) => s.presentCount === 1);
    a.ws.close();
  });

  it("moves everyone into a started session, and back to the lobby when it ends", async () => {
    const { owner, member, teamId, roomId } = await setup();
    const a = openLobby(await connectLobby(owner, roomId));
    const b = openLobby(await connectLobby(member, roomId));
    await a.until((s) => s.presentCount === 2);

    const { session } = await startSession(member, teamId, roomId);
    for (const s of [a, b]) {
      const state = await s.until((x) => x.session !== null);
      expect(state.session).toEqual({
        id: session.id,
        name: "Sprint 42",
        channel: session.channel,
        startedBy: member.id,
        startedByName: "Max Member",
        startedAt: session.createdAt,
      });
      expect(state.lastEnded).toBeNull();
    }

    await endSession(owner, teamId, session.id);
    for (const s of [a, b]) {
      const state = await s.until((x) => x.lastEnded !== null);
      expect(state.session).toBeNull();
      expect(state.lastEnded).toEqual({
        id: session.id,
        name: "Sprint 42",
        endedByName: "Olive Owner",
        auto: false,
      });
    }
    a.ws.close();
    b.ws.close();
  });

  it("arriving while a session is live gets it in the first state", async () => {
    const { owner, member, teamId, roomId } = await setup();
    const { session } = await startSession(owner, teamId, roomId);
    const socket = openLobby(await connectLobby(member, roomId));
    const first = await socket.until(() => true);
    expect(first.session?.id).toBe(session.id);
    socket.ws.close();
  });

  it("shows a rename on the next state", async () => {
    const { owner, member, teamId, roomId } = await setup();
    const socket = openLobby(await connectLobby(member, roomId));
    await socket.until(() => true);
    await owner.json("PATCH", `/api/teams/${teamId}/rooms/${roomId}`, { name: "Checkout" });
    const state = await socket.until((s) => s.room.name === "Checkout");
    expect(state.room).toEqual({ id: roomId, name: "Checkout" });
    socket.ws.close();
  });

  it("doesn't send an unchanged state again on refresh", async () => {
    const { owner, roomId } = await setup();
    const socket = openLobby(await connectLobby(owner, roomId));
    await socket.until(() => true);
    await new Promise((r) => setTimeout(r, 400)); // let the presence broadcast settle
    const count = socket.states.length;
    await refreshLobby(env, roomId);
    expect(await closedWithin(socket, 100)).toBe("open");
    expect(socket.states.length).toBe(count);
    socket.ws.close();
  });
});

describe("lobby closing", () => {
  it("removing a member closes all their lobby sockets, and keeps them out", async () => {
    const { owner, member, teamId, roomId } = await setup();
    const o = openLobby(await connectLobby(owner, roomId));
    const m1 = openLobby(await connectLobby(member, roomId));
    const m2 = openLobby(await connectLobby(member, roomId));
    await o.until((s) => s.presentCount === 2);
    await owner.json("DELETE", `/api/teams/${teamId}/members/${member.id}`, undefined, 204);
    await expectClosed(m1, CLOSE_CODES.removed);
    await expectClosed(m2, CLOSE_CODES.removed);
    expect(await closedWithin(o, 100)).toBe("open");
    await o.latest((s) => s.presentCount === 1);
    expect((await connectLobby(member, roomId)).status).toBe(404);
    o.ws.close();
  });

  it("leaving the team closes the leaver's lobby socket", async () => {
    const { member, teamId, roomId } = await setup();
    const socket = openLobby(await connectLobby(member, roomId));
    await socket.until(() => true);
    await member.json("POST", `/api/teams/${teamId}/leave`, {}, 204);
    await expectClosed(socket, CLOSE_CODES.removed);
  });

  it("archiving the room ends its live session and closes the lobby with roomGone", async () => {
    const { owner, member, teamId, roomId } = await setup();
    const { session } = await startSession(owner, teamId, roomId);
    const lobby = openLobby(await connectLobby(member, roomId));
    await lobby.until(() => true);
    const table = accept(await member.connect(session.channel));
    await owner.json("PATCH", `/api/teams/${teamId}/rooms/${roomId}`, { archived: true });
    await expectClosed(lobby, CLOSE_CODES.roomGone);
    await expectClosed(table, CLOSE_CODES.sessionClosed);
  });

  it("deleting the team closes its lobbies with roomGone", async () => {
    const { owner, member, teamId, roomId } = await setup();
    const a = openLobby(await connectLobby(owner, roomId));
    const b = openLobby(await connectLobby(member, roomId));
    await owner.json("DELETE", `/api/teams/${teamId}`, undefined, 204);
    await expectClosed(a, CLOSE_CODES.roomGone);
    await expectClosed(b, CLOSE_CODES.roomGone);
    expect((await connectLobby(owner, roomId)).status).toBe(404);
  });

  it("isn't reachable for the Worker-only methods over HTTP", async () => {
    const { owner, roomId } = await setup();
    const socket = openLobby(await connectLobby(owner, roomId));
    await socket.until(() => true);
    for (const path of ["/disconnect", "/refresh", "/presentCount"]) {
      const res = await owner.request("POST", `/parties/${LOBBY_PARTY}/r-${roomId}${path}`, [
        null,
        4404,
        "x",
      ]);
      expect(res.status, path).not.toBe(200);
    }
    expect(await closedWithin(socket, 100)).toBe("open");
    socket.ws.close();
  });

  // An upgrade that passed the gate just before a removal or archive committed reaches the lobby
  // after the disconnect RPC ran. Simulated by going to the lobby directly, as the Worker would.
  describe("an upgrade that passed the gate before access was taken away", () => {
    const pastGate = (roomId: string, userId: string) =>
      lobbyStub(roomId).fetch(
        new Request(`${ORIGIN}/parties/${LOBBY_PARTY}/${lobbyChannelName(roomId)}`, {
          headers: { Upgrade: "websocket", [USER_ID_HEADER]: userId, [USER_NAME_HEADER]: "X" },
        }),
      );

    it("is refused once the member is removed", async () => {
      const { owner, member, teamId, roomId } = await setup();
      await owner.json("DELETE", `/api/teams/${teamId}/members/${member.id}`, undefined, 204);
      await expectClosed(openLobby(await pastGate(roomId, member.id)), CLOSE_CODES.removed);
      expect(await lobbyStub(roomId).presentCount()).toBe(0);
    });

    it("is refused once the room is archived", async () => {
      const { owner, teamId, roomId } = await setup();
      await owner.json("PATCH", `/api/teams/${teamId}/rooms/${roomId}`, { archived: true });
      await expectClosed(openLobby(await pastGate(roomId, owner.id)), CLOSE_CODES.roomGone);
    });

    it("is refused without a user id", async () => {
      const { roomId } = await setup();
      const res = await lobbyStub(roomId).fetch(
        new Request(`${ORIGIN}/parties/${LOBBY_PARTY}/${lobbyChannelName(roomId)}`, {
          headers: { Upgrade: "websocket" },
        }),
      );
      await expectClosed(openLobby(res), CLOSE_CODES.unauthorized);
    });

    it("is let in while access holds", async () => {
      const { member, roomId } = await setup();
      const socket = openLobby(await pastGate(roomId, member.id));
      await socket.until(() => true);
      expect(await lobbyStub(roomId).presentCount()).toBe(1);
      socket.ws.close();
    });
  });
});

describe("forgotten sessions", () => {
  async function liveRoomLeftEmpty() {
    const ctx = await setup();
    const { session } = await startSession(ctx.owner, ctx.teamId, ctx.roomId);
    const socket = openLobby(await connectLobby(ctx.member, ctx.roomId));
    await socket.until(() => true);
    socket.ws.close();
    await nobodyIn(ctx.roomId);
    return { ...ctx, session };
  }

  const closedBy = (sessionId: string) =>
    env.DB.prepare("SELECT closed_at, closed_by FROM team_sessions WHERE id = ?")
      .bind(sessionId)
      .first<{ closed_at: number | null; closed_by: string | null }>();

  it("arms the alarm for 30 minutes when the last person leaves a live room", async () => {
    const before = Date.now();
    const { roomId } = await liveRoomLeftEmpty();
    const at = await waitForAlarm(roomId);
    expect(at).toBeGreaterThanOrEqual(before + LOBBY_EMPTY_TIMEOUT_MS);
    expect(at).toBeLessThanOrEqual(Date.now() + LOBBY_EMPTY_TIMEOUT_MS);
  });

  it("ends an abandoned session automatically and disconnects its channel", async () => {
    const { owner, roomId, session } = await liveRoomLeftEmpty();
    await waitForAlarm(roomId);
    // Someone still at the poker table without the room page (e.g. an old tab)
    const table = accept(await owner.connect(session.channel));
    expect(await runDurableObjectAlarm(lobbyStub(roomId))).toBe(true);
    const row = await closedBy(session.id);
    expect(row?.closed_at).not.toBeNull();
    expect(row?.closed_by).toBeNull();
    await expectClosed(table, CLOSE_CODES.sessionClosed);

    const socket = openLobby(await connectLobby(owner, roomId));
    const state = await socket.until(() => true);
    expect(state.session).toBeNull();
    expect(state.lastEnded).toMatchObject({ id: session.id, endedByName: null, auto: true });
    socket.ws.close();
  });

  it("disarms when someone comes back, and doesn't end an occupied room's session", async () => {
    const { member, roomId, session } = await liveRoomLeftEmpty();
    await waitForAlarm(roomId);
    const socket = openLobby(await connectLobby(member, roomId));
    await socket.until(() => true);
    expect(await alarmAt(roomId)).toBeNull();
    // Even if an alarm fires anyway, an occupied room keeps its session.
    await runInDurableObject(lobbyStub(roomId), async (_i, state) => {
      await state.storage.put("autoEndSession", session.id);
      await state.storage.setAlarm(Date.now() + 60_000);
    });
    expect(await runDurableObjectAlarm(lobbyStub(roomId))).toBe(true);
    expect((await closedBy(session.id))?.closed_at).toBeNull();
    expect(await closedWithin(socket, 100)).toBe("open");
    socket.ws.close();
  });

  it("gives a session started in an empty room its own 30 minutes", async () => {
    const { owner, teamId, roomId, session } = await liveRoomLeftEmpty();
    const first = await waitForAlarm(roomId);
    await endSession(owner, teamId, session.id);
    const before = Date.now();
    const { session: next } = await startSession(owner, teamId, roomId, "Next");
    const armed = await runInDurableObject(lobbyStub(roomId), async (_i, state) => ({
      at: await state.storage.getAlarm(),
      session: await state.storage.get<string>("autoEndSession"),
    }));
    expect(armed.session).toBe(next.id);
    expect(armed.at).toBeGreaterThanOrEqual(before + LOBBY_EMPTY_TIMEOUT_MS);
    expect(armed.at).toBeGreaterThanOrEqual(first ?? 0);
  });

  it("doesn't end a session other than the one it was armed for", async () => {
    const { owner, teamId, roomId, session } = await liveRoomLeftEmpty();
    await waitForAlarm(roomId);
    await endSession(owner, teamId, session.id);
    const { session: next } = await startSession(owner, teamId, roomId, "Next");
    // As if the refresh after the start had been lost: the alarm still names the old session.
    await runInDurableObject(lobbyStub(roomId), (_i, state) =>
      state.storage.put("autoEndSession", session.id),
    );
    expect(await runDurableObjectAlarm(lobbyStub(roomId))).toBe(true);
    expect((await closedBy(next.id))?.closed_at).toBeNull();
    // It re-arms for the session that is live now.
    expect(await alarmAt(roomId)).not.toBeNull();
    const armedFor = await runInDurableObject(lobbyStub(roomId), (_i, state) =>
      state.storage.get<string>("autoEndSession"),
    );
    expect(armedFor).toBe(next.id);
  });

  it("does nothing when the room has no live session", async () => {
    const { owner, roomId } = await setup();
    const socket = openLobby(await connectLobby(owner, roomId));
    await socket.until(() => true);
    socket.ws.close();
    await nobodyIn(roomId);
    await new Promise((r) => setTimeout(r, 200));
    expect(await alarmAt(roomId)).toBeNull();
  });
});
