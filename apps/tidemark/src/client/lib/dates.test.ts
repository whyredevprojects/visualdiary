import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  daysBetween,
  formatLongDate,
  formatShortDate,
  formatWeekTitle,
  greeting,
  isIsoDate,
  isoWeekday,
  lastWorkingDayPhrase,
  monthRange,
  previousWorkingDay,
  quarterHourTimes,
  roundToQuarter,
  weekKeyOf,
  weekRange,
} from "./dates";

describe("date arithmetic", () => {
  it("adds days across month and year boundaries", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(daysBetween("2026-11-23", "2026-11-30")).toBe(7);
  });

  it("validates ISO dates", () => {
    expect(isIsoDate("2026-11-30")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("30-11-2026")).toBe(false);
    expect(isIsoDate(undefined)).toBe(false);
  });

  it("computes ISO weekdays and week keys", () => {
    expect(isoWeekday("2026-11-30")).toBe(1); // Monday
    expect(isoWeekday("2026-12-06")).toBe(7); // Sunday
    expect(weekKeyOf("2026-11-30")).toBe("2026-W49");
    expect(weekKeyOf("2027-01-01")).toBe("2026-W53");
    expect(weekKeyOf("2025-12-29")).toBe("2026-W01");
  });

  it("round-trips week ranges", () => {
    expect(weekRange("2026-W49")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(weekRange("2026-W01")).toEqual({ from: "2025-12-29", to: "2026-01-04" });
  });

  it("handles months", () => {
    expect(monthRange("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthRange("2028-02").to).toBe("2028-02-29");
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
  });
});

describe("working days", () => {
  const monFri = [1, 2, 3, 4, 5] as const;

  it("finds the previous working day", () => {
    expect(previousWorkingDay("2026-11-30", monFri)).toBe("2026-11-27"); // Mon → Fri
    expect(previousWorkingDay("2026-12-02", monFri)).toBe("2026-12-01");
    expect(previousWorkingDay("2026-12-02", [])).toBe("2026-12-01");
  });

  it('says "yesterday" or the weekday name', () => {
    expect(lastWorkingDayPhrase("2026-12-01", monFri)).toBe("yesterday");
    expect(lastWorkingDayPhrase("2026-11-30", monFri)).toBe("on Friday");
  });
});

describe("formatting", () => {
  it("formats dates without the device time zone", () => {
    expect(formatLongDate("2026-11-30")).toBe("Monday 30 November");
    expect(formatLongDate("2025-11-30", "2026")).toBe("Sunday 30 November 2025");
    expect(formatShortDate("2026-11-30")).toBe("Mon 30 Nov");
    expect(formatWeekTitle("2026-W49")).toBe("Week 49 · 30 Nov–6 Dec");
  });

  it("greets by hour", () => {
    expect(greeting(8)).toBe("Good morning");
    expect(greeting(13)).toBe("Good afternoon");
    expect(greeting(21)).toBe("Good evening");
    expect(greeting(2)).toBe("Good evening");
  });

  it("offers quarter-hour times", () => {
    const times = quarterHourTimes();
    expect(times).toHaveLength(96);
    expect(times[34]).toBe("08:30");
    expect(roundToQuarter("08:37")).toBe("08:30");
    expect(roundToQuarter("23:55")).toBe("00:00");
  });
});
