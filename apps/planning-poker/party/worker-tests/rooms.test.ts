import { describe, expect, it } from "vitest";
import {
  CLOSE_CODES,
  type CreateTeamResponse,
  type TeamDetailDto,
  type TeamSessionDetailDto,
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
} from "./helpers";

/** A team (owner + member) with one open session. */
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
  const { session } = await owner.json<TeamSessionDetailDto>(
    "POST",
    `/api/teams/${team.id}/sessions`,
    { name: "Refinement" },
    201,
  );
  return { owner, member, teamId: team.id, session, room: session.roomName };
}

const close = (c: TestClient, teamId: string, sessionId: string) =>
  c.json("POST", `/api/teams/${teamId}/sessions/${sessionId}/close`);

describe("anonymous code rooms", () => {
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

  it("are for team members only", async () => {
    const { room } = await setup();
    const outsider = await signUp();
    expect((await outsider.connect(room)).status).toBe(404);
  });

  it("let members in and count them once per person", async () => {
    const { owner, member, teamId, room } = await setup();
    const a = accept(await owner.connect(room));
    const b = accept(await member.connect(room));
    const c = accept(await member.connect(room)); // a second tab
    expect(await roomStub(room).participantCount()).toBe(2);
    const detail = await owner.json<TeamDetailDto>("GET", `/api/teams/${teamId}`);
    expect(detail.openSessions[0]?.participants).toBe(2);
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
    const { session: other } = await owner.json<TeamSessionDetailDto>(
      "POST",
      `/api/teams/${teamId}/sessions`,
      { name: "Other" },
      201,
    );
    const inOther = accept(await owner.connect(other.roomName));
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
