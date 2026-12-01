import { describe, expect, it } from "vitest";
import type { EntryDto, JottingDto } from "../../shared/api";
import {
  feelLine,
  intentionShares,
  monthGrid,
  rhythmColumns,
  summariseDays,
  timeline,
} from "./calendar";

const entry = (
  date: string,
  type: "morning" | "evening",
  feel: number | null = null,
): EntryDto => ({
  id: `${date}-${type}`,
  date,
  type,
  form: type === "morning" ? "full" : null,
  wentWell: "x",
  didntGo: "",
  doDifferently: "",
  intentionOutcome: null,
  feel,
  status: "done",
  backfilled: false,
  private: false,
  createdAt: 0,
  updatedAt: 0,
  completedAt: 0,
});

describe("monthGrid", () => {
  it("covers November 2026 in Monday-first weeks", () => {
    const grid = monthGrid("2026-11");
    // 1 Nov 2026 is a Sunday, 30 Nov a Monday.
    expect(grid).toHaveLength(6);
    expect(grid[0]?.[0]).toEqual({ date: "2026-10-26", inMonth: false });
    expect(grid[0]?.[6]).toEqual({ date: "2026-11-01", inMonth: true });
    expect(grid[5]?.[0]).toEqual({ date: "2026-11-30", inMonth: true });
    expect(grid[5]?.[6]).toEqual({ date: "2026-12-06", inMonth: false });
    expect(grid.every((w) => w.length === 7)).toBe(true);
  });

  it("fits February 2027 in four weeks when it starts on Monday", () => {
    expect(monthGrid("2027-02")).toHaveLength(4);
  });
});

describe("summaries and timeline", () => {
  const entries = [
    entry("2026-11-27", "evening", 4),
    entry("2026-11-30", "morning"),
    entry("2026-11-27", "morning"),
  ];

  it("summarises reflected days with the evening stone", () => {
    const map = summariseDays(entries);
    expect(map.get("2026-11-27")).toEqual({
      date: "2026-11-27",
      feel: 4,
      hasMorning: true,
      hasEvening: true,
    });
    expect(map.get("2026-11-30")?.feel).toBeNull();
  });

  it("orders newest date first, morning before evening", () => {
    const groups = timeline(entries);
    expect(groups.map((g) => g.date)).toEqual(["2026-11-30", "2026-11-27"]);
    expect(groups[1]?.entries.map((e) => e.type)).toEqual(["morning", "evening"]);
    expect(groups.map((g) => g.jottingCount)).toEqual([0, 0]);
  });

  it("counts jottings per date, and lists days with only jottings", () => {
    const jotting = (id: string, date: string): JottingDto => ({
      id,
      date,
      localTime: "10:00",
      occurredAt: 0,
      text: "x",
      private: false,
      createdAt: 0,
      updatedAt: 0,
    });
    const groups = timeline(entries, [
      jotting("a", "2026-11-27"),
      jotting("b", "2026-11-28"),
      jotting("c", "2026-11-28"),
    ]);
    expect(groups.map((g) => [g.date, g.entries.length, g.jottingCount])).toEqual([
      ["2026-11-30", 1, 0],
      ["2026-11-28", 0, 2],
      ["2026-11-27", 2, 1],
    ]);
    // A jotting-only day isn't reflected: the calendar summary ignores jottings.
    expect(summariseDays(entries).has("2026-11-28")).toBe(false);
  });
});

describe("insights", () => {
  it("places rhythm cells by weekday", () => {
    const cols = rhythmColumns([
      { date: "2026-11-26", reflected: true, isWorkingDay: true }, // Thu
      { date: "2026-11-27", reflected: false, isWorkingDay: true }, // Fri
      { date: "2026-11-30", reflected: true, isWorkingDay: true }, // Mon
    ]);
    expect(cols).toHaveLength(2);
    expect(cols[0]?.[3]?.date).toBe("2026-11-26");
    expect(cols[0]?.[0]).toBeNull();
    expect(cols[1]?.[0]?.date).toBe("2026-11-30");
  });

  it("splits the feel line at weeks without data", () => {
    const segments = feelLine([1, 5, null, 3], { width: 130, height: 100, padX: 15, padY: 10 });
    expect(segments).toHaveLength(2);
    expect(segments[0]?.[0]).toMatchObject({ x: 15, y: 90, value: 1 });
    expect(segments[0]?.[1]).toMatchObject({ y: 10, value: 5 });
    expect(segments[1]?.[0]).toMatchObject({ x: 115, y: 50, index: 3 });
  });

  it("computes intention shares without unanswered", () => {
    expect(intentionShares({ held: 2, partly: 1, not: 1, unanswered: 9 })).toEqual({
      total: 4,
      held: 0.5,
      partly: 0.25,
      not: 0.25,
    });
    expect(intentionShares({ held: 0, partly: 0, not: 0, unanswered: 3 }).total).toBe(0);
  });
});
