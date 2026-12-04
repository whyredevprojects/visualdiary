import { afterEach, describe, expect, it } from "vitest";
import { parseKind, type ResolvedKind } from "./kind";
import { DISABLED_KINDS, playedKind, roomKind, roundEntry } from "./kind-room";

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
