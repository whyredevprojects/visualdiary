import { describe, expect, it } from "vitest";
import { addDays } from "../../src/shared/dates";
import { computeInsights, deriveIntention, type EntryFacts } from "../../src/shared/insights";

const WD = [1, 2, 3, 4, 5] as const;
const entry = (
  date: string,
  type: EntryFacts["type"],
  extra: Partial<EntryFacts> = {},
): EntryFacts => ({
  date,
  type,
  status: "done",
  doDifferently: "",
  intentionOutcome: null,
  feel: null,
  ...extra,
});

describe("deriveIntention", () => {
  it("prefers the morning intention", () => {
    const list = [
      entry("2026-11-27", "evening", { doDifferently: "Review Sam's PR first" }),
      entry("2026-11-30", "morning", { doDifferently: "  Close Slack after lunch " }),
    ];
    expect(deriveIntention("2026-11-30", WD, list)).toEqual({
      text: "Close Slack after lunch",
      source: "morning",
      fromDate: "2026-11-30",
    });
  });

  it("falls back to the previous working day's evening", () => {
    const list = [entry("2026-11-27", "evening", { doDifferently: "Review Sam's PR first" })];
    expect(deriveIntention("2026-11-30", WD, list)).toEqual({
      text: "Review Sam's PR first",
      source: "previous_evening",
      fromDate: "2026-11-27",
    });
    // A Sunday evening isn't Monday's previous working day.
    expect(
      deriveIntention("2026-11-30", WD, [entry("2026-11-29", "evening", { doDifferently: "x" })]),
    ).toBeNull();
  });

  it("is null when nothing was written", () => {
    expect(deriveIntention("2026-11-30", WD, [entry("2026-11-30", "morning")])).toBeNull();
  });
});

describe("computeInsights", () => {
  const today = "2026-11-30"; // Monday

  it("builds a 12-week rhythm grid ending today", () => {
    const res = computeInsights(
      [entry("2026-11-27", "evening"), entry(today, "morning", { status: "draft" })],
      today,
      WD,
    );
    expect(res.rhythm[0]?.date).toBe("2026-09-14"); // Monday, 11 weeks before
    expect(res.rhythm.at(-1)).toEqual({ date: today, reflected: false, isWorkingDay: true });
    expect(res.rhythm.length).toBe(78);
    expect(res.rhythm.find((d) => d.date === "2026-11-27")?.reflected).toBe(true);
    expect(res.rhythm.find((d) => d.date === "2026-11-29")?.isWorkingDay).toBe(false);
    expect(res.totalEntries).toBe(1); // drafts don't count
  });

  it("averages feel per ISO week", () => {
    const res = computeInsights(
      [
        entry("2026-11-23", "evening", { feel: 2 }),
        entry("2026-11-24", "evening", { feel: 5 }),
        entry("2026-11-25", "evening", { feel: 4 }),
        entry("2026-11-30", "evening", { feel: 3, status: "draft" }),
      ],
      today,
      WD,
    );
    expect(res.feelByWeek).toHaveLength(12);
    expect(res.feelByWeek.at(-1)).toEqual({ weekKey: "2026-W49", average: null });
    expect(res.feelByWeek.at(-2)).toEqual({ weekKey: "2026-W48", average: 3.67 });
  });

  it("counts intention outcomes over the last four weeks, unanswered included", () => {
    const list: EntryFacts[] = [
      entry("2026-11-24", "morning", { doDifferently: "a" }),
      entry("2026-11-24", "evening", { intentionOutcome: "held" }),
      entry("2026-11-25", "morning", { doDifferently: "b" }),
      entry("2026-11-25", "evening", { intentionOutcome: "partly", doDifferently: "c" }),
      // 26th: derived from the 25th's evening, no outcome recorded.
      entry("2026-11-27", "morning", { doDifferently: "d" }),
      entry("2026-11-27", "evening", { intentionOutcome: "not" }),
      // Outside the window.
      entry(addDays(today, -40), "morning", { doDifferently: "old" }),
      entry(addDays(today, -40), "evening", { intentionOutcome: "held" }),
    ];
    expect(computeInsights(list, today, WD).intentions).toEqual({
      held: 1,
      partly: 1,
      not: 1,
      unanswered: 1,
    });
  });
});
