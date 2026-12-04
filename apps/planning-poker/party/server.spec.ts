import { beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { CLOSE_CODES } from "../src/app/shared/team-api";
import { USER_ID_HEADER, USER_ID_KEY } from "./server";
import { flush, T0 } from "./test/clock";
import { FakeConnection } from "./test/fake-partyserver";
import { asConn, createHarness, type Harness, internals } from "./test/harness";

vi.mock("partyserver", async () => await import("./test/fake-partyserver"));

const time = (now: number) => ({ type: "time", now });

/** A kind the server closes once everyone has answered. */
const QUICK = {
  schema: 1,
  id: "quick",
  title: "Quick",
  prompt: "",
  options: [
    { value: "a", label: "A" },
    { value: "b", label: "B" },
  ],
  ballot: "radios",
  visibility: "hidden",
  results: { layout: "per-person", stat: "mode" },
  closeWhen: "all-answered",
};

let h: Harness;

beforeEach(async () => {
  h = await createHarness();
});

describe("onCustomMessage", () => {
  it("SRV-MSG-01: hello merges ppClientId into existing connection state", async () => {
    const conn = h.addConnection();
    conn.state = { __ypsAwarenessIds: [7], foo: 1 };
    await h.request(conn, { type: "hello", clientId: 7 });
    expect(conn.state).toEqual({ __ypsAwarenessIds: [7], foo: 1, ppClientId: 7 });
  });

  it("SRV-MSG-02: hello on a connection with null state", async () => {
    const conn = h.addConnection();
    await h.request(conn, { type: "hello", clientId: 7 });
    expect(conn.state).toEqual({ ppClientId: 7 });
  });

  it("SRV-MSG-03: hello gets no time reply", async () => {
    const conn = h.addConnection();
    conn.send.mockClear();
    conn.sent = [];
    await h.request(conn, { type: "hello", clientId: 7 });
    expect(conn.custom()).toEqual([]);
  });

  it("SRV-MSG-05: malformed input changes nothing and is answered with the time", async () => {
    await h.seed({ storyName: "S" });
    const conn = h.addConnection();
    const before = h.session.toJSON();
    for (const raw of ["xx", '{"type":"check","action":"start","round":0}']) {
      await h.request(conn, raw);
      expect(h.session.toJSON()).toEqual(before);
      expect(conn.custom().at(-1)).toEqual(time(T0));
    }
  });

  it("SRV-MSG-08: errors are caught and logged", async () => {
    const err = new Error("boom");
    vi.spyOn(internals(h.server), "closeRound").mockImplementationOnce(() => {
      throw err;
    });
    await expect(
      h.request(h.addConnection(), { type: "close", kind: "quick", round: "" }),
    ).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith("custom message failed", err);
  });
});

describe("evaluate / queueEvaluate", () => {
  it("SRV-EVAL-01: coalesces many updates into one evaluation", async () => {
    const spy = vi.spyOn(internals(h.server), "evaluate");
    for (let i = 0; i < 5; i++) h.doc.transact(() => h.session.set("storyName", `s${i}`), "client");
    await h.clientWrite(() => undefined);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("SRV-EVAL-02: an awareness change triggers an evaluation", async () => {
    const spy = vi.spyOn(internals(h.server), "evaluate");
    await h.addPlayer("p3", "Cy");
    expect(spy).toHaveBeenCalled();
  });

  it("SRV-EVAL-07: errors are logged and later writes still evaluate", async () => {
    const err = new Error("e");
    const closeRound = vi.spyOn(internals(h.server), "closeRound").mockImplementationOnce(() => {
      throw err;
    });
    // Only a ballot change asks whether the round closes on its own
    await h.clientWrite(() => h.doc.getMap("votes").set("p1", "x"));
    expect(console.error).toHaveBeenCalledWith("evaluate failed", err);
    expect(internals(h.server).evaluateQueued).toBe(false);
    closeRound.mockClear();
    await h.clientWrite(() => h.session.set("storyName", "y"));
    expect(closeRound).not.toHaveBeenCalled();
    await h.clientWrite(() => h.doc.getMap("votes").set("p1", "y"));
    expect(closeRound).toHaveBeenCalledWith("auto");
  });

  it("SRV-ALARM-04: alarm errors are caught and logged", async () => {
    const err = new Error("x");
    vi.spyOn(internals(h.server), "evaluate").mockRejectedValueOnce(err);
    await expect(h.fireAlarm()).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith("alarm failed", err);
  });
});

describe("persistence", () => {
  it("SRV-PERSIST-01: a saved snapshot loads into an equal doc", async () => {
    await h.addPlayer("p1", "Ann");
    await h.clientWrite(() => {
      h.session.set("kind", QUICK);
      h.doc.getMap("votes").set("p1", "a");
    });
    expect(h.history()).toHaveLength(1);
    await h.server.onSave();
    const b = await createHarness({ storage: h.storage });
    expect(b.session.toJSON()).toEqual(h.session.toJSON());
    expect(b.history()).toEqual(h.history());
  });

  it("SRV-PERSIST-02: starts empty without a snapshot", async () => {
    const fresh = await createHarness();
    expect(fresh.session.size).toBe(0);
    expect(fresh.storage.setAlarm).not.toHaveBeenCalled();
  });

  it("SRV-PERSIST-03: client writes are saved after a 2 s debounce", async () => {
    await h.seed({ storyName: "S" });
    vi.advanceTimersByTime(10_000);
    h.storage.put.mockClear();
    await h.clientWrite(() => h.session.set("storyName", "x"));
    vi.advanceTimersByTime(1999);
    expect(h.storage.put).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(h.storage.put).toHaveBeenCalledWith("snapshot", expect.any(Uint8Array));
  });
});

describe("team rooms", () => {
  const TEAM_ROOM = "t-0b8c3f0e-6a1d-4c47-9a53-2f4d1e7c9a10";

  /** What the room's D1 access check (store.roomAccess) answers. */
  interface Access {
    open: boolean;
    member: boolean;
  }
  let access: Access | null | Error;
  /** When set, the access check waits for this before answering. */
  let gate: Promise<void> | null;
  const queries: unknown[][] = [];

  beforeEach(() => {
    access = { open: true, member: true };
    gate = null;
    queries.length = 0;
    const db = {
      prepare: () => ({
        bind: (...args: unknown[]) => ({
          first: async () => {
            queries.push(args);
            if (gate) await gate;
            if (access instanceof Error) throw access;
            if (access === null) return null;
            return { team_id: "team", open: access.open ? 1 : 0, member: access.member ? 1 : 0 };
          },
        }),
      }),
    };
    (h.server as unknown as { env: unknown }).env = { DB: db };
  });

  /** Connects like the Worker does: with the user id header on team rooms. */
  function connect(
    userId: string | null,
    id = `c-${Math.random()}`,
  ): { conn: FakeConnection; done: Promise<void> } {
    const conn = new FakeConnection(id);
    // Like partyserver: registered in its id-keyed map before onConnect runs
    (h.server as unknown as { connections: Map<string, FakeConnection> }).connections.set(id, conn);
    const headers = userId ? { [USER_ID_HEADER]: userId } : undefined;
    const done = h.server.onConnect(asConn(conn), {
      request: new Request("http://x", { headers }),
    } as Parameters<typeof h.server.onConnect>[1]);
    return { conn, done };
  }

  async function connected(userId: string | null, id?: string): Promise<FakeConnection> {
    const { conn, done } = connect(userId, id);
    await done;
    return conn;
  }

  const asTeamRoom = (): void => {
    (h.server as unknown as { name: string }).name = TEAM_ROOM;
  };

  it("SRV-TEAM-01: remembers the user id the Worker attached, next to other state", async () => {
    asTeamRoom();
    const conn = await connected("user-1");
    expect(conn.state).toMatchObject({ [USER_ID_KEY]: "user-1" });
    expect(conn.custom()).toEqual([time(T0)]);
  });

  it("SRV-TEAM-02: closes a team-room connection that arrives without a user", async () => {
    asTeamRoom();
    const conn = await connected(null);
    expect(conn.close).toHaveBeenCalledWith(CLOSE_CODES.unauthorized, expect.any(String));
    expect(conn.custom()).toEqual([]);
    expect(queries).toEqual([]);
  });

  it("SRV-TEAM-03: anonymous rooms still accept connections without a user", async () => {
    const conn = await connected(null);
    expect(conn.close).not.toHaveBeenCalled();
    expect(conn.custom()).toEqual([time(T0)]);
    expect(queries).toEqual([]);
  });

  it("SRV-TEAM-04: disconnect closes one user's sockets, or everyone's", async () => {
    asTeamRoom();
    const a1 = await connected("a");
    const a2 = await connected("a");
    const b = await connected("b");
    expect(h.server.disconnect("a", CLOSE_CODES.removed, "bye")).toBe(2);
    expect(a1.close).toHaveBeenCalledWith(CLOSE_CODES.removed, "bye");
    expect(a2.close).toHaveBeenCalled();
    expect(b.close).not.toHaveBeenCalled();
    expect(h.server.disconnect(null, CLOSE_CODES.sessionClosed, "closed")).toBe(1);
    expect(b.close).toHaveBeenCalledWith(CLOSE_CODES.sessionClosed, "closed");
  });

  it("SRV-TEAM-05: participantCount counts open sockets once per user", async () => {
    asTeamRoom();
    await connected("a");
    await connected("a");
    const b = await connected("b");
    await connected(null); // refused: no user
    expect(h.server.participantCount()).toBe(2);
    b.readyState = 3;
    expect(h.server.participantCount()).toBe(1);
  });

  it("SRV-TEAM-06: a hello keeps the user id", async () => {
    asTeamRoom();
    const conn = await connected("user-1");
    await h.request(conn, { type: "hello", clientId: 7 });
    expect(conn.state).toMatchObject({ [USER_ID_KEY]: "user-1", ppClientId: 7 });
  });

  // partyserver keys its connection map by the client-chosen `_pk` id; a second socket with the
  // same id replaces the first there. Revocation must still reach both.
  it("SRV-TEAM-07: sockets sharing a connection id are all closed and counted", async () => {
    asTeamRoom();
    const first = await connected("a", "same");
    const second = await connected("a", "same");
    const other = await connected("b", "same");
    expect(h.server.participantCount()).toBe(2);
    expect(h.server.disconnect("a", CLOSE_CODES.removed, "bye")).toBe(2);
    expect(first.close).toHaveBeenCalledWith(CLOSE_CODES.removed, "bye");
    expect(second.close).toHaveBeenCalledWith(CLOSE_CODES.removed, "bye");
    expect(other.close).not.toHaveBeenCalled();
    expect(h.server.disconnect(null, CLOSE_CODES.sessionClosed, "closed")).toBe(1);
    expect(other.close).toHaveBeenCalled();
  });

  it("SRV-TEAM-08: re-checks access in D1 and refuses a closed session", async () => {
    asTeamRoom();
    access = { open: false, member: true };
    const conn = await connected("a");
    expect(queries).toEqual([["a", "0b8c3f0e-6a1d-4c47-9a53-2f4d1e7c9a10"]]);
    expect(conn.close).toHaveBeenCalledWith(CLOSE_CODES.sessionClosed, expect.any(String));
    expect(conn.sent).toEqual([]);
    expect(h.server.participantCount()).toBe(0);
  });

  it("SRV-TEAM-09: refuses someone no longer in the team, or a deleted session", async () => {
    asTeamRoom();
    access = { open: true, member: false };
    const removed = await connected("a");
    expect(removed.close).toHaveBeenCalledWith(CLOSE_CODES.removed, expect.any(String));
    access = null;
    const gone = await connected("a");
    expect(gone.close).toHaveBeenCalledWith(CLOSE_CODES.removed, expect.any(String));
    expect(removed.sent).toEqual([]);
    expect(gone.sent).toEqual([]);
  });

  it("SRV-TEAM-10: a failed access check refuses with a retryable code", async () => {
    asTeamRoom();
    access = new Error("D1 down");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const conn = await connected("a");
    expect(conn.close).toHaveBeenCalledWith(1011, expect.any(String));
    expect(conn.sent).toEqual([]);
  });

  // The Worker's gate passed, then a close/removal committed and its disconnect RPC ran while
  // this socket was still being checked: the socket must not end up live.
  it("SRV-TEAM-11: a disconnect during the access check closes the socket for good", async () => {
    asTeamRoom();
    let release = (): void => {};
    gate = new Promise((resolve) => {
      release = resolve;
    });
    const { conn, done } = connect("a");
    await flush();
    expect(h.server.disconnect(null, CLOSE_CODES.sessionClosed, "closed")).toBe(1);
    release();
    await done;
    expect(conn.close).toHaveBeenCalledTimes(1);
    expect(conn.sent).toEqual([]);
    expect(h.server.participantCount()).toBe(0);
    expect(h.server.disconnect(null, CLOSE_CODES.sessionClosed, "closed")).toBe(0);
  });
});

// Requests to the server travel as y-partyserver custom messages: the provider
// sends `__YPS:<json>` and YServer.handleMessage routes it to onCustomMessage. These go
// through that real routing (onMessage) instead of calling onCustomMessage directly.
describe("click path over the wire", () => {
  const wire = (msg: object): string => `__YPS:${JSON.stringify(msg)}`;

  it("SRV-WIRE-01: a connecting client is sent the server time", () => {
    const conn = h.addConnection();
    expect(conn.custom()).toEqual([time(T0)]);
  });

  // RoomService flags a server that hasn't sent `time` by the time the client syncs as outdated,
  // and the client syncs when it gets the reply to its first sync message. Everything here runs
  // synchronously, so moving `sendTime` after an `await` in onConnect fails this test.
  it("SRV-WIRE-03: time is sent on connect, before the reply to the sync step 1", () => {
    const conn = h.addConnection();
    const sv = Y.encodeStateVector(new Y.Doc());
    // messageSync (0), messageYjsSyncStep1 (0), varUint8Array(state vector)
    h.server.onMessage(asConn(conn), new Uint8Array([0, 0, sv.length, ...sv]));
    const timeAt = conn.sent.findIndex((m) => typeof m === "string" && m.startsWith("__YPS:"));
    // messageSync (0), messageYjsSyncStep2 (1)
    const step2At = conn.sent.findIndex((m) => m instanceof Uint8Array && m[0] === 0 && m[1] === 1);
    expect(step2At).toBeGreaterThan(-1);
    expect(timeAt).toBeGreaterThan(-1);
    expect(timeAt).toBeLessThan(step2At);
  });

  it("SRV-WIRE-02: a close request over the wire closes the round", async () => {
    const ann = await h.addPlayer("p1", "Ann");
    await h.addPlayer("p2", "Bob");
    const send = async (msg: object): Promise<void> => {
      h.server.onMessage(asConn(ann.conn), wire(msg));
      await flush();
    };
    await send({ type: "hello", clientId: ann.clientId });
    await h.clientWrite(() => {
      h.session.set("kind", QUICK);
      h.doc.getMap("votes").set("p1", "a");
    });
    expect(h.session.get("result")).toBeUndefined();
    await send({ type: "close", kind: "quick", round: "" });
    expect(h.session.get("result")).toEqual({ round: "", votes: { p1: "a" } });
    expect(h.history()).toMatchObject([{ kindId: "quick", votes: { p1: "a" } }]);
  });
});
