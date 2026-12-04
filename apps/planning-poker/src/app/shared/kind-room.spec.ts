import { afterEach, describe, expect, it } from "vitest";
import { parseKind, type ResolvedKind } from "./kind";
import {
  DISABLED_KINDS,
  kindDeadline,
  newRoundId,
  playedKind,
  revealedResult,
  roomKind,
  roundEntry,
  roundId,
} from "./kind-room";

const T0 = 1_700_000_000_000;

function kind(raw: unknown): ResolvedKind {
  const parsed = parseKind(raw);
  if (!parsed) throw new Error("not a kind");
  return parsed;
}

const MOOD = {
  schema: 1,
  id: "mood",
  title: "Mood",
  prompt: "",
  settings: [
    { key: "topic", label: "Topic", type: "text", optional: true },
    { key: "ticket", label: "Ticket", type: "url", optional: true },
    { key: "secret", label: "Anonymous", type: "checkbox" },
  ],
  options: [
    { value: "up", label: "Up", icon: "🟢" },
    { value: "down", label: "Down", icon: "🔴" },
  ],
  ballot: "radios",
  visibility: "hidden",
  anonymous: { whenSetting: "secret" },
  results: { layout: "per-person", stat: "mode" },
};
const GATE = {
  ...MOOD,
  id: "gate",
  closeWhen: "all-answered",
  next: [{ kind: MOOD }],
};

describe("roomKind", () => {
  const switchedOff = DISABLED_KINDS as string[];
  afterEach(() => {
    switchedOff.length = 0;
  });

  it("KROOM-01: reads a stored kind; anything else is no kind", () => {
    expect(roomKind(MOOD)).toEqual(MOOD);
    expect(roomKind(undefined)).toBeNull();
    expect(roomKind({ ...MOOD, ballot: "?" })).toBeNull();
  });

  it("KROOM-02: a switched-off kind is no kind, nor is one that leads to it", () => {
    switchedOff.push("mood");
    expect(roomKind(MOOD)).toBeNull();
    expect(roomKind(GATE)).toBeNull();
    expect(roomKind({ ...MOOD, id: "other" })).not.toBeNull();
  });
});

describe("playedKind", () => {
  const switchedOff = DISABLED_KINDS as string[];
  afterEach(() => {
    switchedOff.length = 0;
  });
  const OTHER = { ...MOOD, id: "other", title: "Other" };

  it("KROOM-03: the stage, else the picked kind, else null (the room plays the default)", () => {
    expect(playedKind(undefined, undefined)).toBeNull();
    expect(playedKind(MOOD, undefined)).toEqual(MOOD);
    expect(playedKind(MOOD, OTHER)).toEqual(OTHER);
    expect(playedKind(MOOD, "garbage")).toEqual(MOOD);
    // A stage without a picked kind is leftovers
    expect(playedKind(undefined, OTHER)).toBeNull();
  });

  it("KROOM-04: a switched-off picked kind is no kind", () => {
    switchedOff.push("mood");
    expect(playedKind(MOOD, OTHER)).toBeNull();
  });
});

describe("roundEntry", () => {
  const mood = kind(MOOD);
  const players = { p1: "Ann", p2: "Bob", p3: "Cy" };

  it("KROOM-03: records the round with what it meant", () => {
    const entry = roundEntry(mood, {}, { p1: "up", p2: "up", p3: "down" }, players, " S ", T0);
    expect(entry).toEqual({
      story: "S",
      timestamp: T0,
      votes: { p1: "up", p2: "up", p3: "down" },
      players,
      kindId: "mood",
      kindTitle: "Mood",
      outcome: "🟢 Up",
      line: "🟢 Up (2 of 3)",
      labels: { up: "🟢 Up", down: "🔴 Down" },
    });
  });

  it("KROOM-04: an anonymous round keeps the counts and nobody's name", () => {
    const entry = roundEntry(
      mood,
      { secret: true },
      { p1: "up", p2: "down", p3: "up" },
      players,
      "",
      T0,
    );
    expect(entry.votes).toEqual({ a1: "down", a2: "up", a3: "up" });
    expect(entry.players).toEqual({});
    expect(entry.anonymous).toBe(true);
    expect(entry.line).toBe("🟢 Up (2 of 3)");
  });

  it("KROOM-05: the story falls back to the kind's first text; the link is its first URL", () => {
    const settings = { topic: " Sprint 12 ", ticket: " https://x.io/1 " };
    expect(roundEntry(mood, settings, {}, {}, "", T0)).toMatchObject({
      story: "Sprint 12",
      url: "https://x.io/1",
      line: "No votes",
    });
    expect(roundEntry(mood, settings, {}, {}, "Story", T0).story).toBe("Story");
    expect(roundEntry(mood, {}, {}, {}, "", T0)).not.toHaveProperty("url");
  });
});

describe("revealedResult", () => {
  it("KROOM-06: a round is revealed while the stored result is for it", () => {
    const result = { round: "r1", votes: { p1: "5", p2: 3 } };
    expect(revealedResult("r1", result)).toEqual({ round: "r1", votes: { p1: "5" } });
    // A Reset wrote a new round id: the old result no longer applies
    expect(revealedResult("r2", result)).toBeNull();
    // A room that never wrote a round id is round ""
    expect(roundId(undefined)).toBe("");
    expect(revealedResult(undefined, { round: "", votes: {} })).toEqual({ round: "", votes: {} });
    for (const raw of [undefined, null, "r1", { votes: {} }, { round: 1, votes: {} }]) {
      expect(revealedResult("r1", raw)).toBeNull();
    }
    expect(revealedResult("r1", { round: "r1" })).toEqual({ round: "r1", votes: {} });
  });
});

describe("kindDeadline", () => {
  const timed = kind({ ...MOOD, closeWhen: "all-answered", timer: { seconds: 30 } });

  it.each([
    ["running with an end", timed, "running", T0, T0],
    ["paused", timed, "paused", T0, null],
    ["idle", timed, "idle", T0, null],
    ["running without an end", timed, "running", null, null],
    ["running with an end that isn't a number", timed, "running", String(T0), null],
    ["running with an end of NaN", timed, "running", Number.NaN, null],
    ["running with an end of Infinity", timed, "running", Number.POSITIVE_INFINITY, null],
    ["a kind without a timer (the room's free timer)", kind(MOOD), "running", T0, null],
  ])("KROOM-07: %s", (_, k, state, end, deadline) => {
    expect(kindDeadline(k, state, end)).toBe(deadline);
  });
});

describe("round ids", () => {
  it("KROOM-08: a fresh round id is new text every time; anything else stored is round ''", () => {
    const ids = new Set(Array.from({ length: 50 }, () => newRoundId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^\S+$/);
    for (const raw of [null, 1, {}, [], true]) expect(roundId(raw)).toBe("");
    expect(roundId("r1")).toBe("r1");
  });

  it("KROOM-09: a result is null when its votes are garbage, and keeps only text votes", () => {
    expect(revealedResult("r1", { round: "r1", votes: [1, 2] })).toEqual({
      round: "r1",
      votes: {},
    });
    expect(revealedResult("r1", { round: "r1", votes: { a: null, b: "x", c: ["y"] } })).toEqual({
      round: "r1",
      votes: { b: "x" },
    });
    expect(revealedResult("r1", [{ round: "r1", votes: {} }])).toBeNull();
  });
});

describe("playedKind with switched-off stages", () => {
  const switchedOff = DISABLED_KINDS as string[];
  afterEach(() => {
    switchedOff.length = 0;
  });

  it("KROOM-10: a switched-off or broken stage falls back to the picked kind", () => {
    const OTHER = { ...MOOD, id: "other" };
    switchedOff.push("other");
    expect(playedKind(MOOD, OTHER)).toEqual(MOOD);
    expect(playedKind(MOOD, { ...MOOD, id: "x", ballot: "?" })).toEqual(MOOD);
  });
});

describe("roundEntry, more", () => {
  const players = { p1: "Ann", p2: "Bob" };

  it("KROOM-11: an anonymous round with nobody voting has no votes and no names", () => {
    const entry = roundEntry(kind(MOOD), { secret: true }, {}, players, "S", T0);
    expect(entry).toMatchObject({ votes: {}, players: {}, anonymous: true, line: "No votes" });
  });

  it("KROOM-12: the story is never a url; only the first text and the first url are used", () => {
    const two = kind({
      ...MOOD,
      settings: [
        { key: "link", label: "Link", type: "url", optional: true },
        { key: "a", label: "A", type: "text", optional: true },
        { key: "b", label: "B", type: "text", optional: true },
        { key: "link2", label: "Link 2", type: "url", optional: true },
      ],
      anonymous: undefined,
    });
    const entry = roundEntry(
      two,
      { link: " ", link2: "https://b.io", a: "", b: "Second" },
      {},
      {},
      "  ",
      T0,
    );
    expect(entry.story).toBe("Second");
    expect(entry.url).toBe("https://b.io");
  });

  it("KROOM-13: a round with typed-in options records their labels as typed that round", () => {
    const poll = kind({
      ...MOOD,
      settings: [{ key: "choices", label: "Choice", type: "list", min: 2, max: 4 }],
      options: { fromSetting: "choices" },
      anonymous: undefined,
      results: { layout: "per-option", stat: "mode" },
    });
    const entry = roundEntry(poll, { choices: ["Tea", "Coffee"] }, { p1: "Tea" }, players, "", T0);
    expect(entry).toMatchObject({
      labels: { Tea: "Tea", Coffee: "Coffee" },
      line: "Tea (1 of 1)",
      kindId: "mood",
      players,
    });
    expect(entry).not.toHaveProperty("anonymous");
  });
});
