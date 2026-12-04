import { describe, expect, it } from "vitest";
import { type LobbyState, parseLobbyState } from "./lobby-protocol";

const ROOM_ID = "00000000-0000-4000-8000-000000000001";
const SESSION_ID = "00000000-0000-4000-8000-000000000002";

const state = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: "state",
  room: { id: ROOM_ID, name: "Checkout" },
  session: {
    id: SESSION_ID,
    name: "Sprint 42 refinement",
    channel: `t-${SESSION_ID}`,
    startedBy: "u1",
    startedByName: "Dana",
    startedAt: 1_700_000_000_000,
  },
  lastEnded: null,
  present: [
    { userId: "u1", name: "Dana" },
    { userId: "u2", name: "Priya" },
  ],
  presentCount: 2,
  ...over,
});

const parse = (v: unknown) => parseLobbyState(JSON.stringify(v));

describe("parseLobbyState", () => {
  it("LOBBY-PARSE-01: a full state with a live session", () => {
    expect(parse(state())).toEqual(state() as unknown as LobbyState);
  });

  it("LOBBY-PARSE-02: the lobby (no session) after one ended", () => {
    const lastEnded = { id: SESSION_ID, name: "Sprint 42", endedByName: null, auto: true };
    expect(parse(state({ session: null, lastEnded, present: [], presentCount: 0 }))).toEqual({
      type: "state",
      room: { id: ROOM_ID, name: "Checkout" },
      session: null,
      lastEnded,
      present: [],
      presentCount: 0,
    });
  });

  it("LOBBY-PARSE-03: a former account as starter", () => {
    const s = state();
    const session = { ...(s["session"] as Record<string, unknown>), startedByName: null };
    expect(parse({ ...s, session })?.session?.startedByName).toBeNull();
  });

  it("LOBBY-PARSE-04: drops unknown fields", () => {
    const parsed = parse({ ...state(), extra: 1, room: { id: ROOM_ID, name: "C", x: 2 } });
    expect(parsed).not.toBeNull();
    expect(parsed).not.toHaveProperty("extra");
    expect(parsed?.room).toEqual({ id: ROOM_ID, name: "C" });
  });

  it("LOBBY-PARSE-05: presentCount may exceed the listed people", () => {
    expect(parse(state({ presentCount: 60 }))?.presentCount).toBe(60);
  });

  it("LOBBY-PARSE-06: not JSON, not an object, another type", () => {
    for (const raw of ["not json", "null", "42", "[]", '"state"']) {
      expect(parseLobbyState(raw)).toBeNull();
    }
    expect(parse(state({ type: "hello" }))).toBeNull();
    expect(parse({ ...state(), type: undefined })).toBeNull();
  });

  it("LOBBY-PARSE-07: a malformed room", () => {
    expect(parse(state({ room: null }))).toBeNull();
    expect(parse(state({ room: { id: ROOM_ID } }))).toBeNull();
    expect(parse(state({ room: { id: 1, name: "Checkout" } }))).toBeNull();
  });

  it("LOBBY-PARSE-08: a malformed or missing session", () => {
    const { session: _, ...missing } = state();
    expect(parse(missing)).toBeNull();
    expect(parse(state({ session: "x" }))).toBeNull();
    const s = state()["session"] as Record<string, unknown>;
    for (const key of ["id", "name", "channel", "startedBy", "startedByName", "startedAt"]) {
      const { [key]: _omit, ...rest } = s;
      expect(parse(state({ session: rest }))).toBeNull();
    }
    expect(parse(state({ session: { ...s, startedAt: "1" } }))).toBeNull();
  });

  it("LOBBY-PARSE-09: a malformed lastEnded", () => {
    const ok = { id: SESSION_ID, name: "S", endedByName: "Dana", auto: false };
    expect(parse(state({ lastEnded: ok }))?.lastEnded).toEqual(ok);
    expect(parse(state({ lastEnded: { ...ok, auto: "no" } }))).toBeNull();
    expect(parse(state({ lastEnded: { ...ok, endedByName: 3 } }))).toBeNull();
    expect(parse(state({ lastEnded: undefined }))).toBeNull();
  });

  it("LOBBY-PARSE-10: one malformed presence entry rejects the state", () => {
    expect(
      parse(state({ present: [{ userId: "u1", name: "Dana" }, { userId: "u2" }] })),
    ).toBeNull();
    expect(parse(state({ present: "Dana" }))).toBeNull();
  });

  it("LOBBY-PARSE-11: presentCount must be a non-negative integer", () => {
    for (const presentCount of [-1, 1.5, "2", null]) {
      expect(parse(state({ presentCount }))).toBeNull();
    }
    expect(
      parseLobbyState(JSON.stringify(state()).replace('"presentCount":2', '"presentCount":1e400')),
    ).toBeNull();
  });
});
