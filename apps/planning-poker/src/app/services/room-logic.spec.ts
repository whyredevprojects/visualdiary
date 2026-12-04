import { describe, expect, it } from "vitest";
import { POINTS } from "../kinds/core";
import type { HistoryEntry } from "../shared/room-protocol";
import { historyKeys, type Player, resolveHistory, roomPlayers, roundBallots } from "./room-logic";

const T0 = 1_700_000_000_000;
const P = (name: string, peerId: string, extra: Partial<Player> = {}): Player => ({
  name,
  peerId,
  ...extra,
});

describe("roomPlayers", () => {
  it("CLI-PTS-01: online players unchanged, in order", () => {
    expect(roomPlayers([P("Ann", "p1"), P("Bob", "p2")], {}, {})).toEqual([
      P("Ann", "p1"),
      P("Bob", "p2"),
    ]);
  });

  it("CLI-PTS-02: departed voters stay, offline, with their known name", () => {
    expect(roomPlayers([P("Ann", "p1")], { p9: "5" }, { p9: "Cy" })).toEqual([
      P("Ann", "p1"),
      { name: "Cy", peerId: "p9", offline: true },
    ]);
  });

  it("CLI-PTS-03: departed voters without a name are Unknown", () => {
    expect(roomPlayers([], { p9: "5" }, {})).toEqual([
      { name: "Unknown", peerId: "p9", offline: true },
    ]);
  });

  // After a rejoin under a new peerId (another browser), the old ballot still counts on the
  // server, so it keeps its own row
  it("CLI-PTS-04: a rejoin under a new peerId keeps the old voted entry as its own row", () => {
    expect(roomPlayers([P("Ann", "p2")], { p1: "5" }, { p1: "Ann" })).toEqual([
      P("Ann", "p2"),
      { name: "Ann", peerId: "p1", offline: true },
    ]);
  });

  it("CLI-PTS-05: an online voter isn't listed again as departed", () => {
    expect(roomPlayers([P("Ann", "p2")], { p2: "8" }, { p2: "Ann" })).toEqual([P("Ann", "p2")]);
  });

  it("CLI-PTS-06: two people with the same name are two players", () => {
    expect(roomPlayers([P("Ann", "p1"), P("Ann", "p2")], {}, {})).toEqual([
      P("Ann", "p1"),
      P("Ann", "p2"),
    ]);
  });

  it("CLI-PTS-07: one person in two tabs (same peerId) is one player, observing if either tab is", () => {
    expect(roomPlayers([P("Ann", "p1"), P("Ann", "p1")], { p1: "3" }, {})).toEqual([
      P("Ann", "p1"),
    ]);
    expect(
      roomPlayers([P("Ann", "p1"), P("Ann", "p1", { observer: true }), P("Bo", "p2")], {}, {}),
    ).toEqual([P("Ann", "p1", { observer: true }), P("Bo", "p2")]);
  });

  it("CLI-PTS-08: keeps the observer flag", () => {
    expect(roomPlayers([P("Ann", "p1", { observer: true })], {}, {})).toEqual([
      P("Ann", "p1", { observer: true }),
    ]);
  });

  it("CLI-PTS-09: unnamed departed voters each keep their row", () => {
    expect(roomPlayers([], { p8: "1", p9: "2" }, {})).toEqual([
      { name: "Unknown", peerId: "p8", offline: true },
      { name: "Unknown", peerId: "p9", offline: true },
    ]);
  });
});

describe("roundBallots", () => {
  it("CLI-BAL-01: point voting counts only its cards, and no observer's", () => {
    const players = [P("Ann", "p1"), P("Bob", "p2", { observer: true }), P("Cy", "p3")];
    const votes = { p1: "5", p2: "8", p3: "4", p4: "", p5: "?" };
    expect(roundBallots(POINTS, {}, votes, players)).toEqual({ p1: "5", p5: "?" });
  });
});

describe("resolveHistory", () => {
  const E = (votes: Record<string, string>, players: Record<string, string>): HistoryEntry => ({
    story: "S",
    timestamp: T0,
    votes,
    players,
    kindId: "points",
    kindTitle: "Point voting",
    outcome: "",
    line: "",
    labels: {},
  });
  const players = (h: HistoryEntry[]) => h[0].players;

  it("CLI-HIST-01: the entry name wins", () => {
    expect(players(resolveHistory([E({ p1: "5" }, { p1: "Ann" })], [], { p1: "Other" }))).toEqual({
      p1: "Ann",
    });
  });

  it("CLI-HIST-02: falls back to names", () => {
    expect(players(resolveHistory([E({ p1: "5" }, {})], [], { p1: "Ann" }))).toEqual({
      p1: "Ann",
    });
  });

  it("CLI-HIST-03: matches an online voter to an offline same-name entry", () => {
    expect(players(resolveHistory([E({ p2: "5" }, { p1: "Ann" })], [P("Ann", "p2")], {}))).toEqual({
      p1: "Ann",
      p2: "Ann",
    });
  });

  it("CLI-HIST-04: no match when the name is not unique online", () => {
    const current = [P("Ann", "p2"), P("Ann", "p1")];
    expect(players(resolveHistory([E({ p2: "5" }, { p1: "Ann" })], current, {}))).toEqual({
      p1: "Ann",
    });
  });

  it("CLI-HIST-05: no match when the old peer is online", () => {
    const current = [P("Ann", "p2"), P("Bob", "p1")];
    expect(players(resolveHistory([E({ p2: "5" }, { p1: "Ann" })], current, {}))).toEqual({
      p1: "Ann",
    });
  });

  it("CLI-HIST-06: an online voter is named from the current players", () => {
    expect(players(resolveHistory([E({ p2: "5" }, {})], [P("Ann", "p2")], {}))).toEqual({
      p2: "Ann",
    });
  });

  it("CLI-HIST-07: an empty entry name falls back to names", () => {
    expect(players(resolveHistory([E({ p1: "5" }, { p1: "" })], [], { p1: "Ann" }))).toEqual({
      p1: "Ann",
    });
  });

  it("CLI-HIST-08: unknown voters stay unnamed", () => {
    expect(players(resolveHistory([E({ p9: "5" }, {})], [], {}))).toEqual({});
  });

  it("CLI-HIST-09: frozen inputs are not mutated", () => {
    const entry = Object.freeze({
      ...E({ p1: "5", p2: "3" }, Object.freeze({ p1: "Ann" })),
      votes: Object.freeze({ p1: "5", p2: "3" }),
    });
    const history: HistoryEntry[] = [entry];
    const current: Player[] = [Object.freeze(P("Bob", "p2"))];
    Object.freeze(history);
    Object.freeze(current);
    const result = resolveHistory(history, current, Object.freeze({ p2: "Bob" }));
    expect(result[0]).not.toBe(entry);
    expect(result[0].players).toEqual({ p1: "Ann", p2: "Bob" });
    expect(entry.players).toEqual({ p1: "Ann" });
  });

  it("CLI-HIST-10: order and other fields are preserved", () => {
    const e1: HistoryEntry = { ...E({}, {}), kindId: "triage", line: "x" };
    const e2: HistoryEntry = { ...E({}, {}), timestamp: T0 - 1, url: "https://x.io" };
    const result = resolveHistory([e1, e2], [], {});
    expect(result).toEqual([
      { ...e1, key: `t${T0}` },
      { ...e2, key: `t${T0 - 1}` },
    ]);
  });

  it("CLI-HIST-11: keys: the id, else the timestamp, unique even when timestamps repeat", () => {
    const entries: HistoryEntry[] = [
      { ...E({}, {}), id: "e1" },
      E({}, {}),
      E({}, {}),
      { ...E({}, {}), timestamp: T0 + 1 },
    ];
    expect(historyKeys(entries)).toEqual(["e1", `t${T0}`, `t${T0}#2`, `t${T0 + 1}`]);
  });

  it("CLI-HIST-12: a rename (by key) replaces the story", () => {
    const entries: HistoryEntry[] = [{ ...E({}, {}), id: "e1", story: "Old" }, E({}, {})];
    const result = resolveHistory(entries, [], {}, { e1: "New", other: "x" });
    expect(result.map((e) => e.story)).toEqual(["New", entries[1]?.story]);
  });
});
