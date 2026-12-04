// Rounds the server closes: kinds with `closeWhen` (src/app/shared/kind.ts). The kinds here
// are the tests' own, not the plugin kinds, so a plugin change can't break these.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POINTS } from "../src/app/kinds/core";
import type { ResolvedKind, Settings } from "../src/app/shared/kind";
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

beforeEach(async () => {
  h = await createHarness({ now: T0 });
  ann = await h.addPlayer("p1", "Ann");
  bob = await h.addPlayer("p2", "Bob");
  h.doc.transact(() => {
    h.session.set("phase", "voting");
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
    expect(h.session.get("phase")).toBe("voting");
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
    expect(h.session.get("phase")).toBe("revealed");
    expect(h.session.has("stage")).toBe(false);
    expect(votes().toJSON()).toEqual({ p1: "s", p2: "l" });
    expect(h.history()).toEqual([
      {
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
    await h.request(ann.conn, { type: "close", kind: "quick" });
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

  it("SRV-KIND-06: closes when the one who hadn't answered leaves", async () => {
    await play(GATE);
    await vote("p1", "yes");
    await h.disconnect(bob.conn);
    expect(stage()).toEqual(SIZE);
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
    // SIZE is revealed by a client: the server leaves its rounds alone
    await vote("p1", "s");
    await vote("p2", "l");
    expect(h.session.get("phase")).toBe("voting");
    expect(votes().size).toBe(2);
    expect(h.history()).toEqual([]);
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

describe("what the server leaves alone", () => {
  it("SRV-KIND-12: a room without a kind (the default kind, point voting)", async () => {
    await vote("p1", "5");
    await vote("p2", "5");
    expect(h.session.toJSON()).toEqual({ phase: "voting", storyName: "Story A" });
    expect(h.history()).toEqual([]);
  });

  it("SRV-KIND-12b: a room that picked point voting itself is left alone too", async () => {
    await play(POINTS);
    await vote("p1", "5");
    await vote("p2", "5");
    await h.request(ann.conn, { type: "close", kind: "points" });
    expect(h.session.get("phase")).toBe("voting");
    expect(h.session.has("stage")).toBe(false);
    expect(h.history()).toEqual([]);
  });

  it("SRV-KIND-13: a kind that a client reveals", async () => {
    await play(SIZE);
    await vote("p1", "s");
    await vote("p2", "l");
    await h.request(ann.conn, { type: "close", kind: "size" });
    expect(h.session.get("phase")).toBe("voting");
    expect(h.history()).toEqual([]);
  });

  it.each([
    ["garbage", { schema: 1, id: "gate", closeWhen: "all-answered" }],
    ["text", "gate"],
  ])("SRV-KIND-14: %s stored as the kind", async (_, stored) => {
    await play(stored);
    await vote("p1", "yes");
    await vote("p2", "yes");
    await h.request(ann.conn, { type: "close", kind: "gate" });
    expect(h.session.has("stage")).toBe(false);
    expect(h.session.get("phase")).toBe("voting");
  });
});

describe("a close request", () => {
  it("SRV-KIND-16: closes the round with the answers so far", async () => {
    await play(GATE);
    await vote("p1", "yes");
    await h.request(ann.conn, { type: "close", kind: "gate" });
    expect(stage()).toEqual(SIZE);
    expect(ann.conn.custom().at(-1)).toEqual(time);
  });

  it("SRV-KIND-17: counts the kind's default for those who haven't answered", async () => {
    await play(QUICK);
    await vote("p1", "l");
    await h.request(bob.conn, { type: "close", kind: "quick" });
    expect(votes().toJSON()).toEqual({ p1: "l", p2: "unsure" });
    expect(h.history()[0].votes).toEqual({ p1: "l", p2: "unsure" });
    expect(h.history()[0].line).toBe("Avg: 4");
  });

  it("SRV-KIND-18: for another kind than the one being played is ignored", async () => {
    await play(GATE);
    await vote("p1", "yes");
    await h.request(ann.conn, { type: "close", kind: "size" });
    await h.request(ann.conn, { type: "close" });
    await h.request(ann.conn, { type: "close", kind: 5 });
    expect(stage()).toBeUndefined();
    expect(votes().size).toBe(1);
  });
});

describe("a round that closes once everyone has chosen one option (closeWhen all)", () => {
  /** CHECK without its countdown. */
  const ALL_YES = kindOf({ ...CHECK, id: "all-yes", timer: undefined });

  it("SRV-KIND-19: closes once everyone present chose that option", async () => {
    await play(ALL_YES, CHECK_SETTINGS);
    await vote("p1", "yes");
    expect(h.session.get("phase")).toBe("voting");
    await vote("p2", "yes");
    expect(h.session.get("phase")).toBe("revealed");
    expect(h.history()).toMatchObject([{ kindId: "all-yes", votes: { p1: "yes", p2: "yes" } }]);
  });

  it("SRV-KIND-20: everyone answering isn't enough while someone chose another option", async () => {
    await play(ALL_YES, CHECK_SETTINGS);
    await vote("p1", "yes");
    await vote("p2", "no");
    expect(h.session.get("phase")).toBe("voting");
    await vote("p2", "yes");
    expect(h.session.get("phase")).toBe("revealed");
  });

  it("SRV-KIND-21: Reveal still closes it early", async () => {
    await play(ALL_YES, CHECK_SETTINGS);
    await vote("p1", "yes");
    await h.request(ann.conn, { type: "close", kind: "all-yes" });
    expect(votes().toJSON()).toEqual({ p1: "yes", p2: "no" });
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
    expect(h.session.get("phase")).toBe("revealed");
    expect(votes().toJSON()).toEqual({ p1: "yes", p2: "no" });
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
    expect(h.session.get("phase")).toBe("voting");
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
    expect(h.session.get("phase")).toBe("voting");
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
    expect(h.session.get("phase")).toBe("voting");
    expect(h.history()).toEqual([]);
  });

  it("SRV-TIMER-06: closes early once everyone said yes, before the deadline", async () => {
    await play(CHECK, CHECK_SETTINGS);
    await start();
    await vote("p1", "yes");
    await vote("p2", "yes");
    expect(h.session.get("phase")).toBe("revealed");
    expect(h.session.get("timerState")).toBe("idle");
    // The alarm still fires, and finds nothing to do
    await fire(T0 + D);
    expect(h.history()).toHaveLength(1);
  });

  it("SRV-TIMER-07: before anyone starts it, the round doesn't close on its own", async () => {
    await play(CHECK, CHECK_SETTINGS);
    await vote("p1", "yes");
    await vote("p2", "yes");
    expect(h.session.get("phase")).toBe("voting");
  });

  it("SRV-TIMER-08: the room's own timer on a kind without a countdown is left alone", async () => {
    await play(SIZE);
    await start();
    await fire(T0 + D);
    expect(h.session.get("phase")).toBe("voting");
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
    expect(cold.session.get("phase")).toBe("voting");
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
