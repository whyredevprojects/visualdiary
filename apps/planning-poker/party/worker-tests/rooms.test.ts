import { describe, expect, it } from "vitest";
import {
  CLOSE_CODES,
  type CreateTeamResponse,
  type StartSessionResponse,
  type TeamRoomDto,
} from "../../src/app/shared/team-api";
import { USER_ID_HEADER } from "../server";
import {
  accept,
  anonymous,
  closedWithin,
  dispatch,
  ORIGIN,
  roomStub,
  signUp,
  type TestClient,
  withAccounts,
} from "./helpers";

/** Starts a session in the room (201: no session was live there). */
const start = (c: TestClient, teamId: string, roomId: string, name: string) =>
  c.json<StartSessionResponse>(
    "POST",
    `/api/teams/${teamId}/rooms/${roomId}/sessions`,
    { name },
    201,
  );

/** The team's first room (General, created with the team). */
function generalRoom(team: CreateTeamResponse["team"]): string {
  const room = team.rooms[0];
  if (!room) throw new Error("team has no room");
  return room.id;
}

/** A team (owner + member) with one open session, in its General room. */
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
  const { session } = await start(owner, team.id, generalRoom(team), "Refinement");
  return { owner, member, teamId: team.id, session, room: session.channel };
}

const close = (c: TestClient, teamId: string, sessionId: string) =>
  c.json("POST", `/api/teams/${teamId}/sessions/${sessionId}/close`);

/** An accounts service that fails every call, counting them. */
function unreachableAccounts() {
  const calls: string[] = [];
  const fail = (method: string) => () => {
    calls.push(method);
    return Promise.reject(new Error('Worker "accounts" not found'));
  };
  return {
    calls,
    env: withAccounts({
      kind: fail("kind"),
      getSession: fail("getSession"),
      getUsers: fail("getUsers"),
    }),
  };
}

describe("anonymous code rooms", () => {
  it("never ask the accounts service, so work while it is down", async () => {
    const service = unreachableAccounts();
    const res = await (await signUp()).connect("planning-poker-QWE123", {}, service.env);
    const socket = accept(res);
    expect(service.calls).toEqual([]);
    socket.ws.close();
  });

  it("connect without signing in", async () => {
    const res = await anonymous().connect("planning-poker-ABC123");
    expect(res.status).toBe(101);
    accept(res).ws.close();
  });

  it("connect from any origin, as before", async () => {
    const res = await anonymous().connect("planning-poker-ZZ9999", {
      Origin: "https://elsewhere.example",
    });
    expect(res.status).toBe(101);
    accept(res).ws.close();
  });

  it("don't expose the Worker-only room methods over HTTP", async () => {
    const room = "planning-poker-RPC001";
    const socket = accept(await anonymous().connect(room));
    for (const path of ["", "/disconnect", "/participantCount"]) {
      const res = await dispatch(
        new Request(`${ORIGIN}/parties/planning-poker/${room}${path}`, {
          method: "POST",
          body: JSON.stringify([null, 4410, "closed"]),
        }),
      );
      expect(res.status, path).not.toBe(200);
    }
    expect(await closedWithin(socket, 100)).toBe("open");
    socket.ws.close();
  });

  it("ignore a user id header sent by the client", async () => {
    const room = "planning-poker-FORGE1";
    const socket = accept(await anonymous().connect(room, { [USER_ID_HEADER]: "someone" }));
    expect(await roomStub(room).participantCount()).toBe(0);
    expect(await roomStub(room).disconnect("someone", 4000, "x")).toBe(0);
    expect(await closedWithin(socket, 100)).toBe("open");
    socket.ws.close();
  });
});

describe("room names", () => {
  it("rejects anything that is neither an anonymous code nor a team room", async () => {
    const client = await signUp();
    const bad = [
      "/parties/planning-poker/planning-poker-abc123", // lowercase code
      "/parties/planning-poker/planning-poker-ABC12", // 5 characters
      "/parties/planning-poker/planning-poker-ABC1234", // 7 characters
      "/parties/planning-poker/ABC123", // no prefix
      "/parties/planning-poker/t-not-a-uuid",
      `/parties/planning-poker/t-${crypto.randomUUID().toUpperCase()}`,
      `/parties/planning-poker/T-${crypto.randomUUID()}`,
      "/parties/planning-poker/anything-i-like",
      "/parties/planning-poker/planning-poker-ABC123/extra",
      "/parties/other-party/planning-poker-ABC123",
      "/parties/planning-poker",
      "/parties/",
    ];
    for (const path of bad) {
      const res = await dispatch(
        new Request(`${ORIGIN}${path}`, { headers: client.headers({ Upgrade: "websocket" }) }),
      );
      expect(res.status, path).toBe(404);
    }
  });

  it("gates plain HTTP requests to rooms the same way", async () => {
    const { room } = await setup();
    const res = await dispatch(new Request(`${ORIGIN}/parties/planning-poker/${room}`));
    expect(res.status).toBe(401);
  });

  it("answers 404 for an unknown team session", async () => {
    const client = await signUp();
    const res = await client.connect(`t-${crypto.randomUUID()}`);
    expect(res.status).toBe(404);
  });
});

describe("team session rooms", () => {
  it("need a signed-in user", async () => {
    const { owner, room } = await setup();
    expect((await anonymous().connect(room)).status).toBe(401);
    // A forged user id header doesn't stand in for a session.
    expect((await anonymous().connect(room, { [USER_ID_HEADER]: owner.id })).status).toBe(401);
  });

  it("go by the accounts service's answer: a signed-out session is refused", async () => {
    const { member, room } = await setup();
    accept(await member.connect(room)).ws.close();
    await member.json("POST", "/api/auth/sign-out");
    expect((await member.connect(room)).status).toBe(401);
  });

  it("answer 503, not 401, while the accounts service can't be asked", async () => {
    const { member, room } = await setup();
    const service = unreachableAccounts();
    const res = await member.connect(room, {}, service.env);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: { code: "accounts_unavailable" } });
    expect(service.calls).toEqual(["getSession"]);
  });

  it("are for team members only", async () => {
    const { room } = await setup();
    const outsider = await signUp();
    expect((await outsider.connect(room)).status).toBe(404);
  });

  it("let members in and count them once per person", async () => {
    const { owner, member, room } = await setup();
    const a = accept(await owner.connect(room));
    const b = accept(await member.connect(room));
    const c = accept(await member.connect(room)); // a second tab
    expect(await roomStub(room).participantCount()).toBe(2);
    for (const s of [a, b, c]) s.ws.close();
  });

  it("refuse cross-origin upgrades", async () => {
    const { member, room } = await setup();
    const res = await member.connect(room, { Origin: "https://evil.example" });
    expect(res.status).toBe(403);
  });

  it("refuse joins once closed, and accept them again after reopening", async () => {
    const { owner, member, teamId, session, room } = await setup();
    await close(member, teamId, session.id);
    const res = await owner.connect(room);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "session_closed" } });

    await owner.json("POST", `/api/teams/${teamId}/sessions/${session.id}/reopen`);
    const again = await member.connect(room);
    expect(again.status).toBe(101);
    accept(again).ws.close();
  });

  it("closing a session disconnects everyone in it", async () => {
    const { owner, member, teamId, session, room } = await setup();
    const a = accept(await owner.connect(room));
    const b = accept(await member.connect(room));
    await close(member, teamId, session.id);
    for (const s of [a, b]) {
      const event = await closedWithin(s);
      expect(event).not.toBe("open");
      if (event !== "open") expect(event.code).toBe(CLOSE_CODES.sessionClosed);
    }
  });

  it("closing one session leaves the team's other sessions alone", async () => {
    const { owner, teamId, session, room } = await setup();
    const otherRoom = await owner.json<TeamRoomDto>(
      "POST",
      `/api/teams/${teamId}/rooms`,
      { name: "Other room" },
      201,
    );
    const { session: other } = await start(owner, teamId, otherRoom.id, "Other");
    const inOther = accept(await owner.connect(other.channel));
    const inFirst = accept(await owner.connect(room));
    await close(owner, teamId, session.id);
    expect(await closedWithin(inFirst)).not.toBe("open");
    expect(await closedWithin(inOther, 100)).toBe("open");
    inOther.ws.close();
  });

  it("removing a member disconnects only them, and keeps them out", async () => {
    const { owner, member, teamId, room } = await setup();
    const ownerSocket = accept(await owner.connect(room));
    const memberSocket = accept(await member.connect(room));
    await owner.json("DELETE", `/api/teams/${teamId}/members/${member.id}`, undefined, 204);
    const event = await closedWithin(memberSocket);
    expect(event).not.toBe("open");
    if (event !== "open") expect(event.code).toBe(CLOSE_CODES.removed);
    expect(await closedWithin(ownerSocket, 100)).toBe("open");
    expect((await member.connect(room)).status).toBe(404);
    ownerSocket.ws.close();
  });

  it("leaving the team disconnects the leaver", async () => {
    const { member, teamId, room } = await setup();
    const socket = accept(await member.connect(room));
    await member.json("POST", `/api/teams/${teamId}/leave`, {}, 204);
    const event = await closedWithin(socket);
    expect(event).not.toBe("open");
    if (event !== "open") expect(event.code).toBe(CLOSE_CODES.removed);
  });

  it("the last member leaving deletes the team, disconnecting its rooms", async () => {
    const owner = await signUp("Solo Owner");
    const { team } = await owner.json<CreateTeamResponse>(
      "POST",
      "/api/teams",
      { name: "Solo" },
      201,
    );
    const { session } = await start(owner, team.id, generalRoom(team), "Alone");
    const a = accept(await owner.connect(session.channel));
    const b = accept(await owner.connect(session.channel)); // a second tab
    await owner.json("POST", `/api/teams/${team.id}/leave`, {}, 204);
    for (const s of [a, b]) {
      const event = await closedWithin(s);
      expect(event).not.toBe("open");
      if (event !== "open") expect(event.code).toBe(CLOSE_CODES.sessionClosed);
    }
    expect((await owner.connect(session.channel)).status).toBe(404);
  });

  // partyserver keys connections by the client's `_pk`; a reused id must not hide a socket.
  it("removing a member closes all their sockets, even ones sharing a connection id", async () => {
    const { owner, member, teamId, room } = await setup();
    const first = accept(await member.connect(`${room}?_pk=same`));
    const second = accept(await member.connect(`${room}?_pk=same`));
    const ownerSocket = accept(await owner.connect(`${room}?_pk=same`));
    expect(await roomStub(room).participantCount()).toBe(2);
    await owner.json("DELETE", `/api/teams/${teamId}/members/${member.id}`, undefined, 204);
    for (const s of [first, second]) {
      const event = await closedWithin(s);
      expect(event).not.toBe("open");
      if (event !== "open") expect(event.code).toBe(CLOSE_CODES.removed);
    }
    expect(await closedWithin(ownerSocket, 100)).toBe("open");
    ownerSocket.ws.close();
  });

  it("closing a session closes every socket, even ones sharing a connection id", async () => {
    const { owner, member, teamId, session, room } = await setup();
    const sockets = [
      accept(await member.connect(`${room}?_pk=dup`)),
      accept(await member.connect(`${room}?_pk=dup`)),
      accept(await owner.connect(`${room}?_pk=dup`)),
    ];
    await close(owner, teamId, session.id);
    for (const s of sockets) {
      const event = await closedWithin(s);
      expect(event).not.toBe("open");
      if (event !== "open") expect(event.code).toBe(CLOSE_CODES.sessionClosed);
    }
  });

  // An upgrade that passed the gate just before a close/removal committed reaches the room after
  // the disconnect RPC ran. Simulated by going to the room directly, as the Worker would.
  describe("an upgrade that passed the gate before access was taken away", () => {
    const pastGate = (room: string, userId: string) =>
      roomStub(room).fetch(
        new Request(`${ORIGIN}/parties/planning-poker/${room}`, {
          headers: { Upgrade: "websocket", [USER_ID_HEADER]: userId },
        }),
      );

    it("is refused by the room once the session is closed", async () => {
      const { member, teamId, session, room } = await setup();
      await close(member, teamId, session.id);
      const socket = accept(await pastGate(room, member.id));
      const event = await closedWithin(socket);
      expect(event).not.toBe("open");
      if (event !== "open") expect(event.code).toBe(CLOSE_CODES.sessionClosed);
      expect(await roomStub(room).participantCount()).toBe(0);
    });

    it("is refused by the room once the member is removed", async () => {
      const { owner, member, teamId, room } = await setup();
      await owner.json("DELETE", `/api/teams/${teamId}/members/${member.id}`, undefined, 204);
      const socket = accept(await pastGate(room, member.id));
      const event = await closedWithin(socket);
      expect(event).not.toBe("open");
      if (event !== "open") expect(event.code).toBe(CLOSE_CODES.removed);
    });

    it("is let in while access holds", async () => {
      const { member, room } = await setup();
      const socket = accept(await pastGate(room, member.id));
      expect(await closedWithin(socket, 100)).toBe("open");
      expect(await roomStub(room).participantCount()).toBe(1);
      socket.ws.close();
    });
  });

  it("deleting the team disconnects everyone and keeps them out", async () => {
    const { owner, member, teamId, room } = await setup();
    const a = accept(await owner.connect(room));
    const b = accept(await member.connect(room));
    await owner.json("DELETE", `/api/teams/${teamId}`, undefined, 204);
    for (const s of [a, b]) {
      const event = await closedWithin(s);
      expect(event).not.toBe("open");
      if (event !== "open") expect(event.code).toBe(CLOSE_CODES.sessionClosed);
    }
    expect((await owner.connect(room)).status).toBe(404);
  });
});
