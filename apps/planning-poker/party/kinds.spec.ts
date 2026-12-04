// Rounds the server closes: kinds with `closeWhen` (src/app/shared/kind.ts). The kinds here
// are the tests' own, not the plugin kinds, so a plugin change can't break these.
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { POINTS } from "../src/app/kinds/core";
import { optionLabels, type ResolvedKind, type Settings } from "../src/app/shared/kind";
import { revealedResult } from "../src/app/shared/kind-room";
import {
  CHECK,
  CHECK_SETTINGS,
  GATE,
  kindOf,
  MOOD,
  POLL,
  POLL_SETTINGS,
  SIZE,
} from "../src/testing/kinds";
import { PRESENCE_GRACE_MS } from "./server";
import { T0 } from "./test/clock";
import { createHarness, type Harness, type PlayerHandle } from "./test/harness";

vi.mock("partyserver", async () => await import("./test/fake-partyserver"));

/** Closed by the server, recorded, then revealed: no `next`. Has a default. */
const QUICK = kindOf({ ...SIZE, id: "quick", closeWhen: "all-answered" });

let h: Harness;
let ann: PlayerHandle;
let bob: PlayerHandle;

const votes = () => h.doc.getMap<unknown>("votes");
const vote = (peerId: string, value: unknown) => h.clientWrite(() => votes().set(peerId, value));
const play = (kind: unknown, settings?: Settings) =>
  h.clientWrite(() => {
    h.session.set("kind", kind);
    if (settings) h.session.set("settings", settings);
  });
const stage = () => h.session.get("stage") as ResolvedKind | undefined;
const time = { type: "time", now: T0 };
/** The closed round's frozen result, or null while it is being voted on. */
const result = () => revealedResult(h.session.get("round"), h.session.get("result"));
const revealed = () => result() !== null;
/** Reveal, as a client sends it: for the kind it sees and the current round. */
const reveal = (kind: string, who: PlayerHandle = ann, round = h.session.get("round") ?? "") =>
  h.request(who.conn, { type: "close", kind, round });

beforeEach(async () => {
  h = await createHarness({ now: T0 });
  ann = await h.addPlayer("p1", "Ann");
  bob = await h.addPlayer("p2", "Bob");
  h.doc.transact(() => {
    h.session.set("storyName", "Story A");
    h.doc.getMap("names").set("p1", "Ann");
    h.doc.getMap("names").set("p2", "Bob");
  }, "seed");
});

describe("a round that closes when everyone has answered", () => {
  it("SRV-KIND-01: moves on to the kind of the first rule that matches", async () => {
    await play(GATE);
    await vote("p1", "yes");
    expect(stage()).toBeUndefined();
    await vote("p2", "yes");
    expect(stage()).toEqual(SIZE);
    // A fresh round of the next kind; the round that led there isn't recorded
    expect(votes().size).toBe(0);
    expect(revealed()).toBe(false);
    expect(h.session.get("round")).toEqual(expect.any(String));
    expect(h.session.get("kind")).toEqual(GATE);
    expect(h.history()).toEqual([]);
  });

  it("SRV-KIND-02: falls through to a later rule", async () => {
    await play(GATE);
    await vote("p1", "yes");
    await vote("p2", "no");
    expect(stage()).toEqual(MOOD);
  });

  it("SRV-KIND-03: without a matching rule the round is recorded and revealed", async () => {
    await play(QUICK);
    h.doc.transact(() => {
      h.session.set("timerState", "running");
      h.session.set("timerEndTime", T0 + 5000);
    }, "seed");
    await vote("p1", "s");
    await vote("p2", "l");
    expect(revealed()).toBe(true);
    expect(h.session.has("stage")).toBe(false);
    expect(result()?.votes).toEqual({ p1: "s", p2: "l" });
    expect(h.history()).toEqual([
      {
        id: expect.any(String),
        story: "Story A",
        timestamp: T0,
        votes: { p1: "s", p2: "l" },
        players: { p1: "Ann", p2: "Bob" },
        kindId: "quick",
        kindTitle: "Size",
        outcome: "2.5",
        line: "Avg: 2.5",
        labels: { s: "Small", l: "Large", unsure: "Not sure" },
      },
    ]);
    expect(h.session.get("timerState")).toBe("idle");
    expect(h.session.get("timerEndTime")).toBeNull();
  });

  it("SRV-KIND-04: a revealed round is closed once", async () => {
    await play(QUICK);
    await vote("p1", "s");
    await vote("p2", "l");
    await vote("p1", "l");
    await reveal("quick");
    expect(h.history()).toHaveLength(1);
  });

  it("SRV-KIND-05: waits for everyone connected; a vote that isn't an option is no answer", async () => {
    await play(GATE);
    await vote("p1", "yes");
    await vote("p2", "maybe");
    await vote("p2", 5);
    expect(stage()).toBeUndefined();
    expect(votes().size).toBe(2);
  });

  // QA: a reload or a brief drop of someone who hadn't answered closed the round
  it("SRV-KIND-06: someone who hasn't answered leaving (or reloading) closes nothing", async () => {
    await play(GATE);
    await vote("p1", "yes");
    await h.disconnect(bob.conn);
    expect(stage()).toBeUndefined();
    // Back after a reload: still waited for
    bob = await h.addPlayer("p2", "Bob");
    expect(stage()).toBeUndefined();
    await vote("p2", "yes");
    expect(stage()).toEqual(SIZE);
  });

  it("SRV-KIND-06b: a ballot changing while they are away still waits for them, for a while", async () => {
    await play(QUICK);
    await vote("p1", "s");
    await h.disconnect(bob.conn);
    await vote("p1", "l");
    expect(revealed()).toBe(false);
    // Gone longer than a reload: the next ballot change no longer waits for them
    vi.setSystemTime(T0 + PRESENCE_GRACE_MS);
    await vote("p1", "s");
    // …and doesn't count them: they are no longer one of the round's voters
    expect(result()?.votes).toEqual({ p1: "s" });
  });

  it("SRV-KIND-06c: someone joining late doesn't close a round either", async () => {
    await play(GATE);
    await vote("p1", "yes");
    await h.disconnect(bob.conn);
    vi.setSystemTime(T0 + PRESENCE_GRACE_MS);
    await h.addPlayer("p3", "Cy");
    await h.disconnect(ann.conn);
    await h.addPlayer("p1", "Ann");
    expect(stage()).toBeUndefined();
  });

  it("SRV-KIND-07: observers aren't waited for", async () => {
    await play(GATE);
    await vote("p1", "yes");
    await bob.setObserver(true);
    expect(stage()).toEqual(SIZE);
  });

  it("SRV-KIND-08: a vote of someone who left still counts", async () => {
    await play(GATE);
    await vote("p2", "no");
    await h.disconnect(bob.conn);
    await vote("p1", "yes");
    expect(stage()).toEqual(MOOD);
  });

  // QA: a departed voter's ballot steered `next` while the close check ignored it
  it("SRV-KIND-08b: closing and `next` count the same voters, departed ones with a ballot included", async () => {
    await play(GATE);
    await vote("p2", "no");
    await h.disconnect(bob.conn);
    vi.setSystemTime(T0 + PRESENCE_GRACE_MS);
    await vote("p1", "yes");
    // Not { all: "yes" } (SIZE): Bob's "no" counts for the rules as it did for closing
    expect(stage()).toEqual(MOOD);
  });

  // QA: a "Not confident" voter reloading closed an { all: yes } round as everyone confident
  it("SRV-KIND-08c: a ballot of someone who left blocks { all }", async () => {
    const ALL_YES = kindOf({ ...CHECK, id: "all-yes", timer: undefined });
    await play(ALL_YES, CHECK_SETTINGS);
    await vote("p2", "no");
    await vote("p1", "yes");
    await h.disconnect(bob.conn);
    vi.setSystemTime(T0 + PRESENCE_GRACE_MS);
    await vote("p1", "yes");
    await h.request(ann.conn, "noise");
    expect(revealed()).toBe(false);
    await vote("p2", "yes");
    expect(revealed()).toBe(true);
  });

  it("SRV-KIND-09: nobody connected, nothing to close", async () => {
    await h.disconnect(ann.conn);
    await h.disconnect(bob.conn);
    await play(GATE);
    await vote("p1", "yes");
    expect(stage()).toBeUndefined();
  });

  it("SRV-KIND-10: plays the stage, not the kind that led to it", async () => {
    await play(GATE);
    await vote("p1", "yes");
    await vote("p2", "yes");
    // SIZE has no closeWhen: it waits for Reveal
    await vote("p1", "s");
    await vote("p2", "l");
    expect(revealed()).toBe(false);
    expect(votes().size).toBe(2);
    expect(h.history()).toEqual([]);
    // The stage is a new round: a Reveal for the round before it is stale
    await reveal("size", ann, "");
    expect(revealed()).toBe(false);
    await reveal("size");
    expect(h.history()).toMatchObject([{ kindId: "size", line: "Avg: 2.5" }]);
  });

  it("SRV-KIND-11: settings both kinds have carry over to the next one", async () => {
    const ask = kindOf({
      ...POLL,
      id: "ask",
      closeWhen: "all-answered",
      next: [{ kind: POLL }, { kind: SIZE }],
    });
    await play(ask, POLL_SETTINGS);
    await vote("p1", "Pizza");
    await vote("p2", "Sushi");
    expect(stage()).toEqual(POLL);
    expect(h.session.get("settings")).toEqual(POLL_SETTINGS);
    expect(h.history()).toMatchObject([
      { kindId: "ask", story: "Story A", line: "Tie: Pizza, Sushi (1 each)" },
    ]);
  });
});

describe("rounds without closeWhen (point voting, every kind a person reveals)", () => {
  it("SRV-KIND-12: a room without a kind (the default kind) never closes on its own", async () => {
    await vote("p1", "5");
    await vote("p2", "5");
    expect(h.session.toJSON()).toEqual({ storyName: "Story A" });
    expect(h.history()).toEqual([]);
  });

  it("SRV-KIND-12b: Reveal closes and records a point-voting round, invalid votes left out", async () => {
    await vote("p1", "5");
    await vote("p2", "8");
    h.doc.transact(() => votes().set("p9", "4"), "client");
    await reveal("points");
    expect(h.history()).toEqual([
      {
        id: expect.any(String),
        story: "Story A",
        timestamp: T0,
        votes: { p1: "5", p2: "8" },
        players: { p1: "Ann", p2: "Bob" },
        kindId: "points",
        kindTitle: "Point voting",
        outcome: "6.5",
        line: "Avg: 6.5",
        labels: optionLabels(POINTS, {}),
      },
    ]);
    expect(result()).toEqual({ round: "", votes: { p1: "5", p2: "8" } });
  });

  it("SRV-KIND-13: a kind that a person reveals: recorded with the kind's default", async () => {
    await play(SIZE);
    await vote("p1", "l");
    await h.addPlayer("p3", "Cy", { observer: true });
    await reveal("size");
    expect(result()?.votes).toEqual({ p1: "l", p2: "unsure" });
    expect(h.history()).toMatchObject([{ kindId: "size", line: "Avg: 4" }]);
    // The defaults live in the result; the ballots others see aren't rewritten
    expect(votes().toJSON()).toEqual({ p1: "l" });
  });

  // QA: two people pressing Reveal together saved the round twice
  it("SRV-KIND-13b: two Reveals of the same round close it once", async () => {
    await vote("p1", "3");
    await vote("p2", "5");
    await reveal("points", ann);
    await reveal("points", bob);
    expect(h.history()).toHaveLength(1);
  });

  // QA: a vote landing as the round was revealed changed the result but not the record
  it("SRV-KIND-13c: a vote after the close doesn't change the frozen result", async () => {
    await vote("p1", "1");
    await vote("p2", "2");
    await reveal("points");
    await vote("p3", "21");
    await vote("p2", "8");
    expect(result()?.votes).toEqual({ p1: "1", p2: "2" });
    expect(h.history()[0]?.line).toBe("Avg: 1.5");
  });

  // QA: an offline client's stale Reveal revealed the next round once it reconnected
  it("SRV-KIND-13d: a Reveal for a round that has moved on (Reset, New Round) is refused", async () => {
    await vote("p1", "3");
    await reveal("points");
    await h.clientWrite(() => {
      votes().clear();
      h.session.set("round", "r2");
    });
    expect(revealed()).toBe(false);
    await vote("p1", "13");
    await reveal("points", bob, "");
    expect(revealed()).toBe(false);
    expect(h.history()).toHaveLength(1);
    await reveal("points", bob, "r2");
    expect(result()).toEqual({ round: "r2", votes: { p1: "13" } });
  });

  // QA: Reveal and Reset together left the room revealed with every vote wiped
  it("SRV-KIND-13e: a Reset that crossed the close leaves the new round voting", async () => {
    await vote("p1", "3");
    await vote("p2", "5");
    // The Reset was made on a client that hadn't seen the close yet
    const client = new Y.Doc();
    Y.applyUpdate(client, Y.encodeStateAsUpdate(h.doc));
    await reveal("points");
    expect(revealed()).toBe(true);
    const before = Y.encodeStateVector(client);
    client.transact(() => {
      const v = client.getMap("votes");
      for (const k of Array.from(v.keys())) v.delete(k);
      client.getMap("session").set("round", "r2");
    });
    await h.clientWrite(() => Y.applyUpdate(h.doc, Y.encodeStateAsUpdate(client, before)));
    expect(revealed()).toBe(false);
    expect(votes().size).toBe(0);
    expect(h.history()).toHaveLength(1);
  });

  it("SRV-KIND-13f: an anonymous round is recorded without names", async () => {
    await play(POLL, { ...POLL_SETTINGS, secret: true });
    await vote("p1", "Sushi");
    await reveal("poll");
    expect(h.history()[0]).toMatchObject({ votes: { a1: "Sushi" }, players: {}, anonymous: true });
  });

  it("SRV-KIND-13g: a kind that isn't recorded is still closed and frozen", async () => {
    await play(kindOf({ ...MOOD, id: "quiet", record: false }));
    await vote("p1", "up");
    await reveal("quiet");
    expect(h.history()).toEqual([]);
    expect(result()?.votes).toEqual({ p1: "up" });
  });

  it.each([
    ["garbage", { schema: 1, id: "gate", closeWhen: "all-answered" }],
    ["text", "gate"],
  ])("SRV-KIND-14: %s stored as the kind is played as the default kind", async (_, stored) => {
    await play(stored);
    await vote("p1", "yes");
    await vote("p2", "yes");
    await reveal("gate");
    expect(h.session.has("stage")).toBe(false);
    expect(revealed()).toBe(false);
    await reveal("points");
    expect(h.history()).toMatchObject([{ kindId: "points", votes: {} }]);
  });
});

describe("a close request", () => {
  // QA: Reveal on a first stage applied `next`, and { all } matched with only some answers
  it("SRV-KIND-16: reveals the stage as it is, with the answers so far; never follows next", async () => {
    await play(GATE);
    await vote("p1", "yes");
    await reveal("gate");
    expect(stage()).toBeUndefined();
    expect(result()?.votes).toEqual({ p1: "yes" });
    expect(ann.conn.custom().at(-1)).toEqual(time);
  });

  it("SRV-KIND-16b: with no answers at all, too", async () => {
    await play(GATE);
    await reveal("gate");
    expect(stage()).toBeUndefined();
    expect(revealed()).toBe(true);
  });

  it("SRV-KIND-17: counts the kind's default for those who haven't answered", async () => {
    await play(QUICK);
    await vote("p1", "l");
    await reveal("quick", bob);
    expect(result()?.votes).toEqual({ p1: "l", p2: "unsure" });
    expect(h.history()[0].votes).toEqual({ p1: "l", p2: "unsure" });
    expect(h.history()[0].line).toBe("Avg: 4");
  });

  it("SRV-KIND-18: for another kind than the one being played is ignored", async () => {
    await play(GATE);
    await vote("p1", "yes");
    await reveal("size");
    await h.request(ann.conn, { type: "close" });
    await h.request(ann.conn, { type: "close", kind: 5 });
    // An older client's request names no round: it could close a later one
    await h.request(ann.conn, { type: "close", kind: "gate" });
    expect(stage()).toBeUndefined();
    expect(revealed()).toBe(false);
    expect(votes().size).toBe(1);
  });

  // QA: Reveal was enabled on a Poll with no question or options, and recorded the empty round
  it("SRV-KIND-18b: for a round whose form isn't filled in is ignored", async () => {
    await play(POLL);
    await reveal(POLL.id);
    expect(revealed()).toBe(false);
    expect(h.history()).toEqual([]);
    await play(POLL, { ...POLL_SETTINGS, choices: ["Pizza"] });
    await vote("p1", "0");
    await reveal(POLL.id);
    expect(revealed()).toBe(false);
    await play(POLL, POLL_SETTINGS);
    await reveal(POLL.id);
    expect(revealed()).toBe(true);
    expect(h.history()).toHaveLength(1);
  });

  // QA: renaming an entry by delete + insert duplicated it; entries now have their own id
  it("SRV-KIND-18c: every recorded round has its own id", async () => {
    await reveal("points");
    await h.clientWrite(() => h.session.set("round", "r2"));
    await reveal("points", ann, "r2");
    const ids = h.history().map((e) => e.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(ids.every((id) => typeof id === "string" && id.length > 0)).toBe(true);
  });
});

describe("a round that closes once everyone has chosen one option (closeWhen all)", () => {
  /** CHECK without its countdown. */
  const ALL_YES = kindOf({ ...CHECK, id: "all-yes", timer: undefined });

  it("SRV-KIND-19: closes once everyone present chose that option", async () => {
    await play(ALL_YES, CHECK_SETTINGS);
    await vote("p1", "yes");
    expect(revealed()).toBe(false);
    await vote("p2", "yes");
    expect(revealed()).toBe(true);
    expect(h.history()).toMatchObject([{ kindId: "all-yes", votes: { p1: "yes", p2: "yes" } }]);
  });

  it("SRV-KIND-20: everyone answering isn't enough while someone chose another option", async () => {
    await play(ALL_YES, CHECK_SETTINGS);
    await vote("p1", "yes");
    await vote("p2", "no");
    expect(revealed()).toBe(false);
    await vote("p2", "yes");
    expect(revealed()).toBe(true);
  });

  it("SRV-KIND-21: Reveal still closes it early", async () => {
    await play(ALL_YES, CHECK_SETTINGS);
    await vote("p1", "yes");
    await reveal("all-yes");
    expect(result()?.votes).toEqual({ p1: "yes", p2: "no" });
    expect(h.history()[0]?.votes).toEqual({ p1: "yes", p2: "no" });
  });
});

describe("a round with a countdown (timer)", () => {
  const D = CHECK.timer?.seconds ? CHECK.timer.seconds * 1000 : 0;
  const start = (end = T0 + D) =>
    h.clientWrite(() => {
      h.session.set("timerState", "running");
      h.session.set("timerEndTime", end);
    });
  const fire = async (at: number): Promise<void> => {
    vi.setSystemTime(at);
    await h.fireAlarm();
  };

  it("SRV-TIMER-01: arms the alarm at the deadline once someone starts it", async () => {
    await play(CHECK, CHECK_SETTINGS);
    expect(h.storage.setAlarm).not.toHaveBeenCalled();
    await start();
    expect(h.storage.alarm).toBe(T0 + D);
  });

  it("SRV-TIMER-02: at the deadline, closes the round with the default for whoever didn't answer", async () => {
    await play(CHECK, CHECK_SETTINGS);
    await start();
    await vote("p1", "yes");
    await fire(T0 + D);
    expect(revealed()).toBe(true);
    expect(result()?.votes).toEqual({ p1: "yes", p2: "no" });
    expect(h.history()).toMatchObject([
      {
        story: "Story A",
        kindId: "check",
        votes: { p1: "yes", p2: "no" },
        players: { p1: "Ann", p2: "Bob" },
      },
    ]);
    expect(h.session.get("timerState")).toBe("idle");
    expect(h.session.get("timerEndTime")).toBeNull();
    expect(h.storage.put).toHaveBeenCalledWith("snapshot", expect.any(Uint8Array));
  });

  it("SRV-TIMER-03: an early alarm closes nothing and re-arms for the deadline", async () => {
    await play(CHECK, CHECK_SETTINGS);
    await start();
    await fire(T0 + D - 1000);
    expect(revealed()).toBe(false);
    expect(h.storage.alarm).toBe(T0 + D);
  });

  it("SRV-TIMER-04: nobody there at the deadline: nothing is recorded, the round waits for a start", async () => {
    await play(CHECK, CHECK_SETTINGS);
    await start();
    await vote("p1", "yes");
    await h.disconnect(ann.conn);
    await h.disconnect(bob.conn);
    await fire(T0 + D);
    expect(h.history()).toEqual([]);
    expect(revealed()).toBe(false);
    expect(votes().size).toBe(0);
    expect(h.session.get("timerState")).toBe("idle");
  });

  it("SRV-TIMER-05: a countdown cleared before the deadline (Reset, New Round, another kind) closes nothing", async () => {
    await play(CHECK, CHECK_SETTINGS);
    await start();
    await h.clientWrite(() => {
      h.session.set("timerState", "idle");
      h.session.set("timerEndTime", null);
    });
    await fire(T0 + D);
    expect(revealed()).toBe(false);
    expect(h.history()).toEqual([]);
  });

  it("SRV-TIMER-06: closes early once everyone said yes, before the deadline", async () => {
    await play(CHECK, CHECK_SETTINGS);
    await start();
    await vote("p1", "yes");
    await vote("p2", "yes");
    expect(revealed()).toBe(true);
    expect(h.session.get("timerState")).toBe("idle");
    // The alarm still fires, and finds nothing to do
    await fire(T0 + D);
    expect(h.history()).toHaveLength(1);
  });

  it("SRV-TIMER-07: before anyone starts it, the round doesn't close on its own", async () => {
    await play(CHECK, CHECK_SETTINGS);
    await vote("p1", "yes");
    await vote("p2", "yes");
    expect(revealed()).toBe(false);
  });

  it("SRV-TIMER-08: the room's own timer on a kind without a countdown is left alone", async () => {
    await play(SIZE);
    await start();
    await fire(T0 + D);
    expect(revealed()).toBe(false);
    expect(h.session.get("timerState")).toBe("running");
  });

  // A DO with open sockets stays in memory: one that starts cold past the deadline had nobody
  it("SRV-TIMER-09: a cold DO past the deadline drops the round when it starts", async () => {
    await play(CHECK, CHECK_SETTINGS);
    await start();
    await vote("p1", "yes");
    await h.server.onSave();
    vi.setSystemTime(T0 + D + 5000);
    const cold = await createHarness({ storage: h.storage });
    expect(cold.history()).toEqual([]);
    expect(cold.session.get("timerState")).toBe("idle");
    expect(revealedResult(cold.session.get("round"), cold.session.get("result"))).toBeNull();
  });

  it("SRV-TIMER-10: a cold DO whose alarm fires with nobody there records nothing", async () => {
    await play(CHECK, CHECK_SETTINGS);
    await start();
    await vote("p1", "yes");
    await h.server.onSave();
    vi.setSystemTime(T0 + D);
    const cold = await createHarness({ storage: h.storage });
    await cold.fireAlarm();
    expect(cold.history()).toEqual([]);
    expect(cold.session.get("timerState")).toBe("idle");
    expect(cold.doc.getMap("votes").size).toBe(0);
  });
});

describe("who counts, and chains of stages", () => {
  it("SRV-KIND-22: a connected observer's ballot counts neither for closing, the result nor next", async () => {
    await h.addPlayer("p3", "Cy", { observer: true });
    await play(GATE);
    await vote("p3", "no");
    await vote("p1", "yes");
    expect(stage()).toBeUndefined();
    await vote("p2", "yes");
    // Not MOOD: Cy's "no" is an observer's
    expect(stage()).toEqual(SIZE);
  });

  it("SRV-KIND-22b: ...and is left out of a revealed round's result and record", async () => {
    await h.addPlayer("p3", "Cy", { observer: true });
    await play(SIZE);
    await vote("p3", "l");
    await vote("p1", "s");
    await reveal("size");
    expect(result()?.votes).toEqual({ p1: "s", p2: "unsure" });
    expect(h.history()[0]?.votes).toEqual({ p1: "s", p2: "unsure" });
  });

  it.each([
    ["just left (a reload)", 0, { p1: "s", p2: "unsure" }],
    ["left longer ago than the grace period", PRESENCE_GRACE_MS, { p1: "s" }],
  ])(
    "SRV-KIND-23: someone who %s without answering gets the default on Reveal",
    async (_, after, expected) => {
      await play(SIZE);
      await vote("p1", "s");
      await h.disconnect(bob.conn);
      vi.setSystemTime(T0 + after);
      await reveal("size");
      expect(result()?.votes).toEqual(expected);
    },
  );

  it("SRV-KIND-24: the record names departed voters from the names map; a ballot without a name has none", async () => {
    await play(SIZE);
    await vote("p2", "l");
    await vote("p9", "s");
    await h.disconnect(bob.conn);
    vi.setSystemTime(T0 + PRESENCE_GRACE_MS);
    await reveal("size");
    expect(h.history()[0]).toMatchObject({
      votes: { p1: "unsure", p2: "l", p9: "s" },
      players: { p1: "Ann", p2: "Bob" },
    });
    expect(h.history()[0]?.players).not.toHaveProperty("p9");
  });

  it("SRV-KIND-25: a stage that closes on its own moves the room on again", async () => {
    const OUTER = kindOf({ ...GATE, id: "outer", next: [{ kind: GATE }] });
    await play(OUTER);
    await vote("p1", "no");
    await vote("p2", "no");
    expect(stage()).toEqual(GATE);
    const round = h.session.get("round");
    await vote("p1", "yes");
    await vote("p2", "yes");
    expect(stage()).toEqual(SIZE);
    expect(h.session.get("round")).not.toBe(round);
    // Neither gate is recorded (record: false); the last stage waits for Reveal
    expect(h.history()).toEqual([]);
    await vote("p1", "l");
    await reveal("size");
    expect(h.history()).toMatchObject([{ kindId: "size", votes: { p1: "l", p2: "unsure" } }]);
  });

  it("SRV-KIND-26: a Reveal for the kind that led to the stage is ignored", async () => {
    await play(GATE);
    await vote("p1", "yes");
    await vote("p2", "yes");
    await reveal("gate");
    expect(revealed()).toBe(false);
    expect(stage()).toEqual(SIZE);
  });
});

describe("a countdown with next rules", () => {
  /** CHECK, leading on: everyone confident → SIZE, else MOOD. Recorded. */
  const TIMED_GATE = kindOf({
    ...CHECK,
    id: "timed-gate",
    next: [{ when: { all: "yes" }, kind: SIZE }, { kind: MOOD }],
  });
  const D = (CHECK.timer?.seconds ?? 0) * 1000;
  const start = () =>
    h.clientWrite(() => {
      h.session.set("timerState", "running");
      h.session.set("timerEndTime", T0 + D);
    });

  it("SRV-TIMER-11: when it runs out, the defaults steer next; the round is recorded and the room moves on", async () => {
    await play(TIMED_GATE, CHECK_SETTINGS);
    await start();
    await vote("p1", "yes");
    vi.setSystemTime(T0 + D);
    await h.fireAlarm();
    expect(stage()).toEqual(MOOD);
    expect(revealed()).toBe(false);
    expect(votes().size).toBe(0);
    expect(h.session.get("timerState")).toBe("idle");
    expect(h.history()).toMatchObject([{ kindId: "timed-gate", votes: { p1: "yes", p2: "no" } }]);
    // The settings both kinds have carry over: MOOD has none
    expect(h.session.get("settings")).toEqual({});
  });

  it("SRV-TIMER-12: everyone confident before it runs out leads to the first rule's kind", async () => {
    await play(TIMED_GATE, CHECK_SETTINGS);
    await start();
    await vote("p1", "yes");
    await vote("p2", "yes");
    expect(stage()).toEqual(SIZE);
    expect(h.session.get("timerState")).toBe("idle");
  });

  it("SRV-TIMER-13: Reveal during the countdown reveals the round as it is and stops the clock", async () => {
    await play(TIMED_GATE, CHECK_SETTINGS);
    await start();
    await vote("p1", "yes");
    await reveal("timed-gate");
    expect(stage()).toBeUndefined();
    expect(result()?.votes).toEqual({ p1: "yes", p2: "no" });
    expect(h.session.get("timerState")).toBe("idle");
    expect(h.session.get("timerEndTime")).toBeNull();
    // The alarm armed for the deadline finds nothing left to close
    vi.setSystemTime(T0 + D);
    await h.fireAlarm();
    expect(h.history()).toHaveLength(1);
  });
});
