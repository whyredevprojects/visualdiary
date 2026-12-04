// Rounds the server closes: kinds with `closeWhen` (src/app/shared/kind.ts). The kinds here
// are the tests' own, not the plugin kinds, so a plugin change can't break these.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResolvedKind, Settings } from "../src/app/shared/kind";
import { GATE, kindOf, MOOD, POLL, POLL_SETTINGS, SIZE } from "../src/testing/kinds";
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
  it("SRV-KIND-12: a room without a kind (point voting)", async () => {
    await vote("p1", "5");
    await vote("p2", "5");
    expect(h.session.toJSON()).toEqual({ phase: "voting", storyName: "Story A" });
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

  it("SRV-KIND-15: a room in confidence mode", async () => {
    await play(GATE);
    await h.seed({ mode: "confidence" });
    await vote("p1", "yes");
    await vote("p2", "yes");
    await h.request(ann.conn, { type: "close", kind: "gate" });
    expect(stage()).toBeUndefined();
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
