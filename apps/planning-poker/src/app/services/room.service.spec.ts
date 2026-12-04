import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Y from "yjs";
import { FakeProvider, fakeProviderFactory } from "../../testing/fake-provider";
import { CHECK, CHECK_SETTINGS } from "../../testing/kinds";
import { POINTS } from "../kinds/core";
import { optionLabels } from "../shared/kind";
import type { HistoryEntry } from "../shared/room-protocol";
import { RoomService, Y_PROVIDER_FACTORY } from "./room.service";

const T0 = 1_700_000_000_000;
/** What a point-voting round with no votes records, besides its story, time, votes and players. */
const EMPTY_ROUND = {
  kindId: "points",
  kindTitle: "Point voting",
  outcome: "",
  line: "No numeric votes",
  labels: optionLabels(POINTS, {}),
};
type Uuid = `${string}-${string}-${string}-${string}-${string}`;

let svc: RoomService;
let p: FakeProvider;
let uuidCalls = 0;

const session = (d: Y.Doc = p.doc) => d.getMap<unknown>("session");
function join(
  code = "ABC123",
  name = "Ann",
  { connected = true, synced = true } = {},
): FakeProvider {
  svc.connect(code, name);
  const provider = FakeProvider.instances.at(-1);
  if (!provider) throw new Error("no provider created");
  p = provider;
  if (connected) p.status("connected");
  if (synced) p.synced(true);
  return p;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("pp-peer-id", "me");
  vi.useFakeTimers({ now: T0, toFake: ["Date", "setTimeout", "clearTimeout"] });
  uuidCalls = 0;
  vi.spyOn(crypto, "randomUUID").mockImplementation(() => `uuid-${++uuidCalls}` as Uuid);
  TestBed.configureTestingModule({
    providers: [{ provide: Y_PROVIDER_FACTORY, useValue: fakeProviderFactory }],
  });
  svc = TestBed.inject(RoomService);
});

afterEach(() => {
  svc.disconnect();
  FakeProvider.reset();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("connect / disconnect / observer", () => {
  it("SVC-CONN-01: creates the provider and sets awareness", () => {
    join();
    // The page's own host: `ng serve` proxies /parties to `wrangler dev`.
    expect(p.host).toBe(location.host);
    expect(p.room).toBe("planning-poker-ABC123");
    expect(p.opts).toEqual({ party: "planning-poker" });
    expect(p.awareness.getLocalState()).toEqual({ name: "Ann", peerId: "me", observer: undefined });
    expect(svc.myPeerId()).toBe("me");
  });

  it("SVC-CONN-02: creates and persists a peer id once", () => {
    localStorage.clear();
    join();
    expect(svc.myPeerId()).toBe("uuid-1");
    expect(localStorage.getItem("pp-peer-id")).toBe("uuid-1");
    join();
    expect(svc.myPeerId()).toBe("uuid-1");
    expect(crypto.randomUUID).toHaveBeenCalledTimes(1);
  });

  it("SVC-CONN-03: restores observer mode", () => {
    localStorage.setItem("pp-observer", "true");
    join();
    expect(svc.isObserver()).toBe(true);
    expect(p.awareness.getLocalState()).toMatchObject({ observer: true });
  });

  it("SVC-CONN-04: sends hello on connect", () => {
    join("ABC123", "Ann", { connected: false });
    p.status("connected");
    expect(svc.connected()).toBe(true);
    expect(p.sendMessage).toHaveBeenCalledTimes(1);
    expect(p.sendMessage).toHaveBeenCalledWith(
      JSON.stringify({ type: "hello", clientId: p.doc.clientID }),
    );
    p.status("disconnected");
    expect(svc.connected()).toBe(false);
    expect(p.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("SVC-CONN-05: writes session defaults only after the first sync", () => {
    join("ABC123", "Ann", { synced: false });
    expect(session().size).toBe(0);
    expect(p.doc.getMap("names").size).toBe(0);
    p.synced(true);
    expect(session().toJSON()).toEqual({
      phase: "voting",
      storyName: "",
      timerDuration: 60,
      timerState: "idle",
      timerVisible: false,
    });
    expect(p.doc.getMap("names").toJSON()).toEqual({ me: "Ann" });
  });

  it("SVC-CONN-06: doesn't overwrite the room's existing values", () => {
    join("ABC123", "Ann", { synced: false });
    p.remote((d) => {
      session(d).set("phase", "revealed");
      session(d).set("timerDuration", 90);
    });
    p.synced(true);
    expect(svc.phase()).toBe("revealed");
    expect(svc.timerDuration()).toBe(90);
  });

  it("SVC-CONN-07: initialises once", () => {
    join("ABC123", "Ann", { synced: false });
    p.synced(false);
    expect(session().size).toBe(0);
    p.synced(true);
    expect(session().get("phase")).toBe("voting");
    p.remote((d) => d.getMap("names").set("me", "Other"));
    p.synced(true);
    expect(p.doc.getMap("names").get("me")).toBe("Other");
  });

  it("SVC-CONN-08: disconnect resets every signal", () => {
    join();
    p.remote((d) => {
      const s = session(d);
      s.set("phase", "revealed");
      s.set("storyName", "S");
      s.set("timerState", "running");
      s.set("timerEndTime", T0 + 1000);
      s.set("timerRemainingOnPause", 5);
      s.set("timerDuration", 90);
      s.set("timerVisible", true);
      d.getMap("votes").set("me", "5");
      d.getArray<HistoryEntry>("history").push([
        { story: "S", timestamp: T0, votes: {}, players: {}, ...EMPTY_ROUND },
      ]);
    });
    p.custom(JSON.stringify({ type: "time", now: T0 + 500 }));
    p.addRemote({ name: "Bob", peerId: "p2" });
    const provider = p;

    svc.disconnect();

    expect(provider.destroy).toHaveBeenCalledTimes(1);
    expect(svc.connected()).toBe(false);
    expect(svc.isObserver()).toBe(false);
    expect(svc.uniquePlayers()).toEqual([]);
    expect(svc.votes()).toEqual({});
    expect(svc.resolvedHistory()).toEqual([]);
    expect(svc.phase()).toBe("voting");
    expect(svc.storyName()).toBe("");
    expect(svc.timerDuration()).toBe(60);
    expect(svc.timerEndTime()).toBeNull();
    expect(svc.timerState()).toBe("idle");
    expect(svc.timerRemainingOnPause()).toBe(0);
    expect(svc.timerVisible()).toBe(false);
    expect(svc.serverOffset()).toBe(0);
    // PIN: the peer id survives a disconnect
    expect(svc.myPeerId()).toBe("me");
  });

  it("SVC-CONN-09: toggling observer persists and drops my vote", () => {
    join();
    svc.vote("5");
    svc.toggleObserver();
    expect(localStorage.getItem("pp-observer")).toBe("true");
    expect(p.awareness.getLocalState()).toEqual({ name: "Ann", peerId: "me", observer: true });
    expect(p.doc.getMap("votes").has("me")).toBe(false);

    svc.toggleObserver();
    expect(localStorage.getItem("pp-observer")).toBeNull();
    expect(p.awareness.getLocalState()).toEqual({ name: "Ann", peerId: "me", observer: undefined });
  });

  it("SVC-CONN-10: toggling observer while disconnected does nothing", () => {
    expect(() => svc.toggleObserver()).not.toThrow();
    expect(svc.isObserver()).toBe(false);
    expect(localStorage.getItem("pp-observer")).toBeNull();
  });
});

describe("timer", () => {
  const setTimer = (values: Record<string, unknown>) =>
    p.remote((d) => {
      for (const [k, v] of Object.entries(values)) session(d).set(k, v);
    });

  beforeEach(() => {
    join();
    vi.setSystemTime(T0);
  });

  it("SVC-TMR-01: starts from the duration", () => {
    svc.startTimer();
    expect(svc.timerEndTime()).toBe(T0 + 60_000);
    expect(svc.timerState()).toBe("running");
    expect(svc.timerRemainingOnPause()).toBe(0);
  });

  it("SVC-TMR-02: resumes from the paused remainder", () => {
    setTimer({ timerState: "paused", timerRemainingOnPause: 25.5 });
    svc.startTimer();
    expect(svc.timerEndTime()).toBe(T0 + 25_500);
  });

  it("SVC-TMR-03: pauses with the remaining seconds", () => {
    setTimer({ timerState: "running", timerEndTime: T0 + 60_000 });
    vi.setSystemTime(T0 + 15_000);
    svc.pauseTimer();
    expect(svc.timerState()).toBe("paused");
    expect(svc.timerRemainingOnPause()).toBe(45);
    expect(svc.timerEndTime()).toBeNull();
  });

  it("SVC-TMR-04: an overdue pause keeps 0 seconds", () => {
    setTimer({ timerState: "running", timerEndTime: T0 + 5000 });
    vi.setSystemTime(T0 + 9000);
    svc.pauseTimer();
    expect(svc.timerRemainingOnPause()).toBe(0);
  });

  it("SVC-TMR-05: pausing without an end time does nothing", () => {
    const spy = vi.fn();
    session().observe(spy);
    svc.pauseTimer();
    expect(spy).not.toHaveBeenCalled();
  });

  it("SVC-TMR-06: reset", () => {
    svc.startTimer();
    svc.resetTimer();
    expect(svc.timerState()).toBe("idle");
    expect(svc.timerEndTime()).toBeNull();
    expect(svc.timerRemainingOnPause()).toBe(0);
  });

  it("SVC-TMR-07: adjusting an idle timer clamps at 10 s", () => {
    svc.adjustDuration(30);
    expect(svc.timerDuration()).toBe(90);
    svc.adjustDuration(-60);
    expect(svc.timerDuration()).toBe(30);
    svc.adjustDuration(-60);
    expect(svc.timerDuration()).toBe(10);
    expect(svc.timerEndTime()).toBeNull();
  });

  it("SVC-TMR-08: adjusting a running timer moves the end time", () => {
    setTimer({ timerState: "running", timerDuration: 60, timerEndTime: T0 + 60_000 });
    svc.adjustDuration(30);
    expect(svc.timerDuration()).toBe(90);
    expect(svc.timerEndTime()).toBe(T0 + 90_000);
  });

  it("SVC-TMR-09: adjusting a paused timer clamps the remainder at 0", () => {
    setTimer({ timerState: "paused", timerDuration: 60, timerRemainingOnPause: 20 });
    svc.adjustDuration(-30);
    expect(svc.timerDuration()).toBe(30);
    expect(svc.timerRemainingOnPause()).toBe(0);
  });

  it("SVC-TMR-10: a clamped adjustment does not move a running timer", () => {
    setTimer({ timerState: "running", timerDuration: 10, timerEndTime: T0 + 10_000 });
    svc.adjustDuration(-30);
    expect(svc.timerDuration()).toBe(10);
    expect(svc.timerEndTime()).toBe(T0 + 10_000);
  });

  it("SVC-TMR-11: a partly clamped adjustment moves the end time by the applied delta", () => {
    setTimer({ timerState: "running", timerDuration: 20, timerEndTime: T0 + 20_000 });
    svc.adjustDuration(-30);
    expect(svc.timerDuration()).toBe(10);
    expect(svc.timerEndTime()).toBe(T0 + 10_000);
  });

  it("SVC-TMR-13: a partly clamped adjustment moves a paused timer by the applied delta", () => {
    setTimer({ timerState: "paused", timerDuration: 20, timerRemainingOnPause: 15 });
    svc.adjustDuration(-30);
    expect(svc.timerDuration()).toBe(10);
    expect(svc.timerRemainingOnPause()).toBe(5);
  });

  it("SVC-TMR-12: toggles timer visibility", () => {
    svc.toggleTimerVisible();
    expect(svc.timerVisible()).toBe(true);
    svc.toggleTimerVisible();
    expect(svc.timerVisible()).toBe(false);
  });
});

describe("voting and history", () => {
  const entry = (story: string, timestamp: number): HistoryEntry => ({
    story,
    timestamp,
    votes: {},
    players: {},
    ...EMPTY_ROUND,
  });
  const history = () => p.doc.getArray<HistoryEntry>("history").toArray();
  const seedHistory = (entries: HistoryEntry[]) =>
    p.remote((d) => d.getArray<HistoryEntry>("history").push(entries));

  beforeEach(() => join());

  it("SVC-VOTE-01: vote and clear", () => {
    svc.vote("5");
    expect(svc.votes()).toEqual({ me: "5" });
    svc.clearVote();
    expect(svc.votes()).toEqual({});
  });

  it("SVC-VOTE-02: reveal records names and votes", () => {
    p.remote((d) => {
      session(d).set("storyName", "S");
      d.getMap("votes").set("p9", "8");
      d.getMap("names").set("p9", "Cy");
    });
    svc.vote("5");
    p.addRemote({ name: "Bob", peerId: "p2" });
    svc.startTimer();
    svc.revealVotes();
    expect(history()[0]).toEqual({
      story: "S",
      timestamp: T0,
      votes: { me: "5", p9: "8" },
      players: { me: "Ann", p9: "Cy", p2: "Bob" },
      kindId: "points",
      kindTitle: "Point voting",
      outcome: "6.5",
      line: "Avg: 6.5",
      labels: optionLabels(POINTS, {}),
    });
    expect(svc.phase()).toBe("revealed");
    expect(svc.timerState()).toBe("idle");
  });

  it("SVC-VOTE-03: online names override stored names", () => {
    p.remote((d) => d.getMap("names").set("me", "Old"));
    svc.vote("5");
    svc.revealVotes();
    expect(history()[0].players["me"]).toBe("Ann");
  });

  it("SVC-VOTE-04: reset round keeps the story", () => {
    p.remote((d) => {
      session(d).set("phase", "revealed");
      session(d).set("storyName", "S");
      d.getMap("votes").set("p2", "3");
    });
    svc.startTimer();
    svc.resetRound();
    expect(svc.votes()).toEqual({});
    expect(svc.phase()).toBe("voting");
    expect(svc.storyName()).toBe("S");
    expect(svc.timerState()).toBe("idle");
  });

  it("SVC-VOTE-05: new round clears the story", () => {
    p.remote((d) => {
      session(d).set("phase", "revealed");
      session(d).set("storyName", "S");
    });
    svc.vote("5");
    svc.newRound();
    expect(svc.votes()).toEqual({});
    expect(svc.phase()).toBe("voting");
    expect(svc.storyName()).toBe("");
  });

  it("SVC-VOTE-06: edits a history story by timestamp", () => {
    const [a, b, c] = [entry("A", 1), entry("B", 2), entry("C", 3)];
    seedHistory([a, b, c]);
    svc.updateHistoryStory(2, "New");
    expect(history()).toEqual([a, { ...b, story: "New" }, c]);
  });

  it("SVC-VOTE-07: deletes a history entry by timestamp", () => {
    const [a, b, c] = [entry("A", 1), entry("B", 2), entry("C", 3)];
    seedHistory([a, b, c]);
    svc.deleteHistoryEntry(2);
    expect(history()).toEqual([a, c]);
    svc.deleteHistoryEntry(999);
    expect(history()).toEqual([a, c]);
  });

  // PIN: edit and delete are keyed by timestamp, so of two entries with the same timestamp
  // only the first can be targeted
  it("SVC-VOTE-08: entries with the same timestamp collide", () => {
    const [a, b] = [entry("A", T0), entry("B", T0)];
    seedHistory([a, b]);
    svc.updateHistoryStory(T0, "X");
    expect(history()).toEqual([{ ...a, story: "X" }, b]);
    svc.deleteHistoryEntry(T0);
    expect(history()).toEqual([b]);
  });

  it("SVC-VOTE-09: write methods are safe while not connected", () => {
    svc.disconnect();
    expect(() => {
      svc.vote("1");
      svc.clearVote();
      svc.revealVotes();
      svc.resetRound();
      svc.newRound();
      svc.updateStoryName("x");
      svc.startKindTimer();
      svc.updateHistoryStory(1, "x");
      svc.deleteHistoryEntry(1);
      svc.startTimer();
      svc.pauseTimer();
      svc.resetTimer();
      svc.adjustDuration(10);
      svc.toggleTimerVisible();
    }).not.toThrow();
  });
});

describe("a kind with a timer", () => {
  const time = (now = T0) => p.custom(JSON.stringify({ type: "time", now }));
  const play = () =>
    p.remote((d) => {
      session(d).set("kind", CHECK);
      session(d).set("settings", CHECK_SETTINGS);
    });

  beforeEach(() => {
    join();
    time(T0 + 2000);
    play();
  });

  it("SVC-KT-01: the ballot is locked until someone starts the countdown", () => {
    expect(svc.ballotLocked()).toBe(true);
    svc.vote("yes");
    expect(p.doc.getMap("votes").size).toBe(0);
    svc.startKindTimer();
    expect(svc.ballotLocked()).toBe(false);
    expect(svc.kindDeadline()).toBe(T0 + 2000 + 60_000);
    expect(session().get("timerState")).toBe("running");
    svc.vote("yes");
    expect(p.doc.getMap("votes").toJSON()).toEqual({ me: "yes" });
  });

  it("SVC-KT-02: starting it clears votes cast before (and isn't restarted while it runs)", () => {
    p.remote((d) => d.getMap("votes").set("p2", "yes"));
    svc.startKindTimer();
    expect(p.doc.getMap("votes").size).toBe(0);
    vi.setSystemTime(T0 + 10_000);
    svc.startKindTimer();
    expect(svc.kindDeadline()).toBe(T0 + 62_000);
  });

  it("SVC-KT-03: can't start before the settings are filled in, or without the server", () => {
    p.remote((d) => session(d).delete("settings"));
    svc.startKindTimer();
    expect(svc.ballotLocked()).toBe(true);
    play();
    p.status("disconnected");
    svc.startKindTimer();
    expect(svc.ballotLocked()).toBe(true);
  });

  it.each([
    ["Reset", () => svc.resetRound()],
    ["New Round", () => svc.newRound()],
    ["another kind", () => svc.selectKind({ ...CHECK, id: "other" })],
  ])("SVC-KT-04: %s clears the countdown", (_, act) => {
    svc.startKindTimer();
    act();
    expect(session().get("timerState")).toBe("idle");
    expect(session().get("timerEndTime")).toBeNull();
    expect(svc.kindDeadline()).toBeNull();
  });

  it.each([
    ["Reset", () => svc.resetRound()],
    ["New Round", () => svc.newRound()],
    ["another kind", () => svc.selectKind({ ...CHECK, id: "other" })],
  ])("SVC-KT-04b: %s clears the countdown in the same update as the round", (_, act) => {
    // A run-out point timer stays "running" with a past end: the server must never see the
    // new round (or kind) next to that stale deadline, or it closes the round on arrival
    svc.startKindTimer();
    let updates = 0;
    const count = (): void => {
      updates++;
    };
    p.doc.on("update", count);
    act();
    p.doc.off("update", count);
    expect(updates).toBe(1);
  });

  it("SVC-KT-05: Reveal asks the server to close the round", () => {
    svc.startKindTimer();
    svc.revealVotes();
    expect(p.sendMessage.mock.calls.at(-1)).toEqual(['{"type":"close","kind":"check"}']);
  });

  it("SVC-KT-06: a kind without a timer is never locked, and has no countdown to start", () => {
    p.remote((d) => session(d).set("kind", { ...CHECK, id: "untimed", timer: undefined }));
    expect(svc.ballotLocked()).toBe(false);
    svc.startKindTimer();
    expect(session().get("timerState")).not.toBe("running");
  });
});

describe("server support for close requests", () => {
  const time = () => p.custom(JSON.stringify({ type: "time", now: T0 }));

  it("SVC-SRV-01: a current server sends time before the sync completes", () => {
    join("ABC123", "Ann", { synced: false });
    expect(svc.canAskServer()).toBe(false);
    time();
    p.synced(true);
    expect(svc.serverReady()).toBe(true);
    expect(svc.serverOutdated()).toBe(false);
    expect(svc.canAskServer()).toBe(true);
    p.status("disconnected");
    expect(svc.canAskServer()).toBe(false);
  });

  it("SVC-SRV-02: synced without time means the server is out of date", () => {
    join();
    expect(svc.serverOutdated()).toBe(true);
    expect(svc.canAskServer()).toBe(false);
    // A late `time` (e.g. after a redeploy and reconnect) clears it
    time();
    expect(svc.serverOutdated()).toBe(false);
    expect(svc.canAskServer()).toBe(true);
  });

  it("SVC-SRV-03: disconnect resets it", () => {
    join();
    time();
    svc.disconnect();
    expect(svc.serverReady()).toBe(false);
    expect(svc.serverOutdated()).toBe(false);
  });
});

describe("server messages", () => {
  beforeEach(() => join());

  it("SVC-MSG-01: time messages set the clock offset", () => {
    p.custom(JSON.stringify({ type: "time", now: T0 + 1500 }));
    expect(svc.serverOffset()).toBe(1500);
    expect(svc.serverNow()).toBe(T0 + 1500);
  });

  it("SVC-MSG-02: other messages are ignored", () => {
    p.custom("xx");
    p.custom('{"type":"other","now":5}');
    p.custom('{"type":"time","now":"5"}');
    expect(svc.serverOffset()).toBe(0);
  });

  it("SVC-MSG-03: negative offsets", () => {
    p.custom(JSON.stringify({ type: "time", now: T0 - 800 }));
    expect(svc.serverOffset()).toBe(-800);
  });

  it("SVC-MSG-04: a null payload is ignored", () => {
    expect(() => p.custom("null")).not.toThrow();
    expect(svc.serverOffset()).toBe(0);
  });
});

describe("derived signals", () => {
  beforeEach(() => join());

  it("SVC-DER-04: players follow the roomPlayers rules", () => {
    p.remote((d) => {
      d.getMap("votes").set("p9", "5");
      d.getMap("names").set("p9", "Cy");
    });
    expect(svc.uniquePlayers()).toEqual([
      { name: "Ann", peerId: "me", observer: false },
      { name: "Cy", peerId: "p9", offline: true },
    ]);
  });
});

describe("team rooms and server-side ends", () => {
  const room = "t-0b7c1f4e-2d3a-4c5b-8e9f-112233445566";

  function joinTeam(): FakeProvider {
    svc.connectTo(room, "Ann Account");
    const provider = FakeProvider.instances.at(-1);
    if (!provider) throw new Error("no provider created");
    p = provider;
    p.status("connected");
    p.synced(true);
    return p;
  }

  it("SVC-TEAM-01: connects to the given room name with the account name", () => {
    joinTeam();
    expect(p.room).toBe(room);
    expect(p.opts).toEqual({ party: "planning-poker" });
    expect(p.awareness.getLocalState()).toMatchObject({ name: "Ann Account", peerId: "me" });
  });

  it.each([
    [4410, "closed"],
    [4403, "removed"],
    [4401, "unauthorized"],
  ] as const)(
    "SVC-TEAM-02: close code %i ends the room (%s) and stops reconnecting",
    (code, end) => {
      joinTeam();
      p.close(code, "bye");
      expect(svc.ended()).toBe(end);
      expect(svc.connected()).toBe(false);
      expect(p.disconnect).toHaveBeenCalledTimes(1);
    },
  );

  it("SVC-TEAM-03: other closes count as failed attempts until the next connection", () => {
    joinTeam();
    p.close(1006);
    p.close(1006);
    expect(svc.failedAttempts()).toBe(2);
    expect(svc.ended()).toBeNull();
    expect(p.disconnect).not.toHaveBeenCalled();
    p.status("connected");
    expect(svc.failedAttempts()).toBe(0);
  });

  it("SVC-TEAM-04: a close from a replaced provider is ignored", () => {
    const old = joinTeam();
    joinTeam();
    old.close(4410);
    expect(svc.ended()).toBeNull();
  });

  it("SVC-TEAM-05: disconnect clears the end", () => {
    joinTeam();
    p.close(4410);
    svc.disconnect();
    expect(svc.ended()).toBeNull();
    expect(svc.failedAttempts()).toBe(0);
  });

  it("SVC-TEAM-06: quick rooms still connect by code", () => {
    join("XYZ789");
    expect(p.room).toBe("planning-poker-XYZ789");
  });
});
