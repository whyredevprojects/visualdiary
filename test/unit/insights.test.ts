import { describe, expect, it } from "vitest";
import type { EntryDto, LinkDto, PersonDto } from "../../src/shared/api-types";
import { sprintDays } from "../../src/shared/dates";
import type { Sentiment } from "../../src/shared/domain";
import { computeInsights, emptyCounts, findThreads, moodScore } from "../../src/shared/insights";

const DAYS = sprintDays("2026-03-02", 2);
const alice: PersonDto = { id: "alice", name: "Alice", isMember: true };
const bob: PersonDto = { id: "bob", name: "Bob", isMember: true };

let seq = 0;
function entry(
  id: string,
  startDate: string,
  endDate: string,
  sentiment: Sentiment,
  authorId = "alice",
  createdAt = ++seq,
): EntryDto {
  return {
    id,
    sprintId: "s",
    authorId,
    startDate,
    endDate,
    text: id,
    sentiment,
    createdAt,
    updatedAt: createdAt,
  };
}

function link(id: string, fromEntryId: string, toEntryId: string): LinkDto {
  return { id, sprintId: "s", fromEntryId, toEntryId, createdAt: 0 };
}

function insights(entries: EntryDto[], links: LinkDto[] = [], people = [alice, bob]) {
  return computeInsights({ days: DAYS, people, entries, links });
}

describe("moodScore", () => {
  it("is null when nothing was logged", () => {
    expect(moodScore(emptyCounts())).toBeNull();
  });

  it("is (good − bad) / total", () => {
    expect(moodScore({ good: 1, neutral: 0, bad: 0 })).toBe(1);
    expect(moodScore({ good: 0, neutral: 0, bad: 2 })).toBe(-1);
    expect(moodScore({ good: 0, neutral: 3, bad: 0 })).toBe(0);
    expect(moodScore({ good: 2, neutral: 1, bad: 1 })).toBe(0.25);
    expect(moodScore({ good: 1, neutral: 0, bad: 3 })).toBe(-0.5);
  });
});

describe("computeInsights: day counts", () => {
  it("counts a spanning entry on every day it covers", () => {
    const result = insights([entry("a", "2026-03-03", "2026-03-05", "good")]);
    const goodDays = result.team.filter((d) => d.counts.good === 1).map((d) => d.date);
    expect(goodDays).toEqual(["2026-03-03", "2026-03-04", "2026-03-05"]);
    expect(result.team).toHaveLength(DAYS.length);
    expect(result.team[0]).toEqual({ date: "2026-03-02", counts: emptyCounts(), score: null });
  });

  it("counts an entry spanning the weekend on both Friday and Monday", () => {
    const result = insights([entry("a", "2026-03-06", "2026-03-09", "bad")]);
    const badDays = result.team.filter((d) => d.counts.bad > 0).map((d) => d.date);
    expect(badDays).toEqual(["2026-03-06", "2026-03-09"]);
  });

  it("mixes sentiments per day and scores them", () => {
    const result = insights([
      entry("a", "2026-03-02", "2026-03-04", "good"),
      entry("b", "2026-03-03", "2026-03-03", "bad", "bob"),
      entry("c", "2026-03-03", "2026-03-04", "neutral", "bob"),
    ]);
    const tue = result.team.find((d) => d.date === "2026-03-03");
    expect(tue?.counts).toEqual({ good: 1, neutral: 1, bad: 1 });
    expect(tue?.score).toBe(0);
    const wed = result.team.find((d) => d.date === "2026-03-04");
    expect(wed?.counts).toEqual({ good: 1, neutral: 1, bad: 0 });
    expect(wed?.score).toBe(0.5);
  });

  it("totals count entries, not entry-days", () => {
    const result = insights([
      entry("a", "2026-03-02", "2026-03-13", "good"),
      entry("b", "2026-03-03", "2026-03-03", "bad", "bob"),
    ]);
    expect(result.totals).toEqual({ good: 1, neutral: 0, bad: 1 });
  });

  it("splits moods per person", () => {
    const result = insights([
      entry("a", "2026-03-02", "2026-03-02", "good"),
      entry("b", "2026-03-02", "2026-03-02", "bad", "bob"),
    ]);
    const [a, b] = result.people;
    expect(a?.person.id).toBe("alice");
    expect(a?.counts).toEqual({ good: 1, neutral: 0, bad: 0 });
    expect(a?.days[0]?.score).toBe(1);
    expect(b?.counts).toEqual({ good: 0, neutral: 0, bad: 1 });
    expect(b?.days[0]?.score).toBe(-1);
    expect(b?.days[1]?.score).toBeNull();
  });
});

describe("findThreads", () => {
  it("returns nothing without links", () => {
    expect(findThreads([entry("a", "2026-03-02", "2026-03-02", "good")], [])).toEqual([]);
  });

  it("groups connected entries regardless of link direction", () => {
    const es = [
      entry("a", "2026-03-04", "2026-03-04", "good"),
      entry("b", "2026-03-02", "2026-03-02", "good"),
      entry("c", "2026-03-03", "2026-03-03", "bad"),
      entry("lonely", "2026-03-03", "2026-03-03", "bad"),
    ];
    const threads = findThreads(es, [link("l1", "a", "b"), link("l2", "c", "b")]);
    expect(threads).toHaveLength(1);
    // Causes before effects: c and a both point at b; c starts earlier.
    expect(threads[0]?.entries.map((e) => e.id)).toEqual(["c", "a", "b"]);
    expect(threads[0]?.links.map((l) => l.id).sort()).toEqual(["l1", "l2"]);
  });

  it("finds separate components, larger ones first", () => {
    const es = [
      entry("x1", "2026-03-02", "2026-03-02", "good"),
      entry("x2", "2026-03-03", "2026-03-03", "good"),
      entry("y1", "2026-03-04", "2026-03-04", "good"),
      entry("y2", "2026-03-05", "2026-03-05", "good"),
      entry("y3", "2026-03-06", "2026-03-06", "good"),
    ];
    const threads = findThreads(es, [
      link("lx", "x1", "x2"),
      link("ly1", "y1", "y2"),
      link("ly2", "y3", "y2"),
    ]);
    expect(threads.map((t) => t.entries.map((e) => e.id))).toEqual([
      ["y1", "y3", "y2"],
      ["x1", "x2"],
    ]);
  });

  it("orders equally sized threads by their earliest entry", () => {
    const es = [
      entry("late1", "2026-03-10", "2026-03-10", "good"),
      entry("late2", "2026-03-11", "2026-03-11", "good"),
      entry("early1", "2026-03-02", "2026-03-02", "good"),
      entry("early2", "2026-03-12", "2026-03-12", "good"),
    ];
    const threads = findThreads(es, [link("l1", "late1", "late2"), link("l2", "early2", "early1")]);
    // The early thread comes first; inside it the arrow puts early2 first.
    expect(threads.map((t) => t.entries[0]?.id)).toEqual(["early2", "late1"]);
  });

  it("breaks start-date ties between ready entries by createdAt", () => {
    const es = [
      entry("second", "2026-03-02", "2026-03-02", "good", "alice", 200),
      entry("first", "2026-03-02", "2026-03-02", "good", "alice", 100),
      entry("effect", "2026-03-02", "2026-03-02", "bad", "alice", 50),
    ];
    const [thread] = findThreads(es, [
      link("l1", "second", "effect"),
      link("l2", "first", "effect"),
    ]);
    expect(thread?.entries.map((e) => e.id)).toEqual(["first", "second", "effect"]);
  });

  it("puts an effect after its cause even when it starts earlier", () => {
    const es = [
      entry("cause", "2026-03-05", "2026-03-05", "bad"),
      entry("effect", "2026-03-02", "2026-03-06", "bad"),
    ];
    const [thread] = findThreads(es, [link("l", "cause", "effect")]);
    expect(thread?.entries.map((e) => e.id)).toEqual(["cause", "effect"]);
  });

  it("survives cycles", () => {
    const es = [
      entry("a", "2026-03-02", "2026-03-02", "good"),
      entry("b", "2026-03-03", "2026-03-03", "good"),
      entry("c", "2026-03-04", "2026-03-04", "good"),
    ];
    const [thread] = findThreads(es, [
      link("l1", "a", "b"),
      link("l2", "b", "c"),
      link("l3", "c", "a"),
    ]);
    expect(thread?.entries.map((e) => e.id)).toEqual(["a", "b", "c"]);
  });

  it("ignores links to unknown entries", () => {
    const es = [
      entry("a", "2026-03-02", "2026-03-02", "good"),
      entry("b", "2026-03-03", "2026-03-03", "good"),
    ];
    const threads = findThreads(es, [link("ghost", "a", "zzz"), link("ghost2", "yyy", "b")]);
    expect(threads).toEqual([]);

    const withReal = findThreads(es, [link("ghost", "a", "zzz"), link("real", "a", "b")]);
    expect(withReal).toHaveLength(1);
    expect(withReal[0]?.links.map((l) => l.id)).toEqual(["real"]);
  });

  it("handles cycles", () => {
    const es = ["a", "b", "c"].map((id, i) => entry(id, DAYS[i] ?? "", DAYS[i] ?? "", "good"));
    const threads = findThreads(es, [
      link("1", "a", "b"),
      link("2", "b", "c"),
      link("3", "c", "a"),
    ]);
    expect(threads).toHaveLength(1);
    expect(threads[0]?.entries).toHaveLength(3);
    expect(threads[0]?.links).toHaveLength(3);
  });
});

describe("computeInsights: roughPatches", () => {
  it("ignores a single bad day", () => {
    expect(insights([entry("a", "2026-03-03", "2026-03-03", "bad")]).roughPatches).toEqual([]);
  });

  it("reports runs of two or more negative days", () => {
    const { roughPatches } = insights([entry("a", "2026-03-03", "2026-03-05", "bad")]);
    expect(roughPatches).toEqual([
      { person: alice, startDate: "2026-03-03", endDate: "2026-03-05", days: 3 },
    ]);
  });

  it("joins separate entries on adjacent days", () => {
    const { roughPatches } = insights([
      entry("a", "2026-03-03", "2026-03-03", "bad"),
      entry("b", "2026-03-04", "2026-03-04", "bad"),
    ]);
    expect(roughPatches).toEqual([
      { person: alice, startDate: "2026-03-03", endDate: "2026-03-04", days: 2 },
    ]);
  });

  it("treats Friday → Monday as consecutive sprint days", () => {
    const { roughPatches } = insights([
      entry("fri", "2026-03-06", "2026-03-06", "bad"),
      entry("mon", "2026-03-09", "2026-03-09", "bad"),
    ]);
    expect(roughPatches).toEqual([
      { person: alice, startDate: "2026-03-06", endDate: "2026-03-09", days: 2 },
    ]);
  });

  it("is broken by a neutral, good or empty day", () => {
    const { roughPatches } = insights([
      entry("a", "2026-03-02", "2026-03-02", "bad"),
      entry("gap", "2026-03-03", "2026-03-03", "neutral"),
      entry("b", "2026-03-04", "2026-03-04", "bad"),
      entry("c", "2026-03-06", "2026-03-06", "bad"),
    ]);
    expect(roughPatches).toEqual([]);
  });

  it("only counts a day as negative when bad outweighs good", () => {
    const { roughPatches } = insights([
      entry("bad", "2026-03-02", "2026-03-03", "bad"),
      entry("good", "2026-03-03", "2026-03-03", "good"),
    ]);
    expect(roughPatches).toEqual([]);
  });

  it("closes a run that lasts to the end of the sprint", () => {
    const { roughPatches } = insights([entry("a", "2026-03-12", "2026-03-13", "bad")]);
    expect(roughPatches).toEqual([
      { person: alice, startDate: "2026-03-12", endDate: "2026-03-13", days: 2 },
    ]);
  });

  it("is per person and sorted longest first, then earliest", () => {
    const { roughPatches } = insights([
      entry("a1", "2026-03-09", "2026-03-10", "bad"),
      entry("a2", "2026-03-02", "2026-03-03", "bad"),
      entry("b", "2026-03-10", "2026-03-13", "bad", "bob"),
      // Alice's bad days don't merge with Bob's good one.
      entry("bg", "2026-03-02", "2026-03-03", "good", "bob"),
    ]);
    expect(roughPatches.map((p) => [p.person.id, p.startDate, p.days])).toEqual([
      ["bob", "2026-03-10", 4],
      ["alice", "2026-03-02", 2],
      ["alice", "2026-03-09", 2],
    ]);
  });
});

describe("findThreads cycle breaking", () => {
  it("breaks a cycle inside it, never by promoting an effect outside it", () => {
    const es = [
      entry("E", "2026-03-02", "2026-03-02", "bad"),
      entry("B", "2026-03-03", "2026-03-03", "bad"),
      entry("C", "2026-03-04", "2026-03-04", "bad"),
      entry("D", "2026-03-05", "2026-03-05", "bad"),
    ];
    const [thread] = findThreads(es, [
      link("l1", "B", "C"),
      link("l2", "C", "D"),
      link("l3", "D", "B"),
      link("l4", "D", "E"),
    ]);
    expect(thread?.entries.map((e) => e.id)).toEqual(["B", "C", "D", "E"]);
  });
});
