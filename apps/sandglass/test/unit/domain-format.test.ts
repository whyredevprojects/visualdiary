import { describe, expect, it } from "vitest";
import {
  checkInterval,
  DEFAULT_DISPLAY,
  defaultOverride,
  describeBalance,
  effectiveTargetMinutes,
  exportCell,
  findOverlap,
  formatClock,
  formatCountdown,
  formatDecimalHours,
  formatHours,
  formatHoursMinutes,
  formatSignedHm,
  isLatePunch,
  MINUS,
  reviewEndOptions,
  roundMinutes,
  spokenDuration,
  sumExportMinutes,
  timesheetMinutes,
} from "../../src/shared/domain";
import { at, compute, day, H, lunch, MON, pto, SAT, seg, TUE, ZONE } from "./domain-fixtures";

describe("decimal hours", () => {
  it("formats with integer arithmetic", () => {
    expect(formatDecimalHours(525)).toBe("8.75");
    expect(formatDecimalHours(540)).toBe("9.00");
    expect(formatDecimalHours(1)).toBe("0.02");
    expect(formatDecimalHours(500)).toBe("8.33");
    expect(formatDecimalHours(505)).toBe("8.42");
    expect(formatDecimalHours(525, 1)).toBe("8.8");
    expect(formatDecimalHours(525, 0)).toBe("9");
    expect(formatDecimalHours(0)).toBe("0.00");
    expect(formatDecimalHours(-30)).toBe("-0.50");
  });

  it("formats H:MM", () => {
    expect(formatHoursMinutes(525)).toBe("8:45");
    expect(formatHoursMinutes(5)).toBe("0:05");
    expect(formatHoursMinutes(-20)).toBe(`${MINUS}0:20`);
    expect(formatHours(525, { hoursFormat: "hm", decimalPlaces: 2 })).toBe("8:45");
    expect(formatHours(525, DEFAULT_DISPLAY)).toBe("8.75");
  });
});

describe("rounding", () => {
  it("rounds to the nearest step, half up", () => {
    expect(roundMinutes(487, 0)).toBe(487);
    expect(roundMinutes(487, 15)).toBe(480); // 8:07 → 8:00
    expect(roundMinutes(488, 15)).toBe(495); // 8:08 → 8:15 (7.5 rounds up... 8 is past it)
    expect(roundMinutes(487.5, 15)).toBe(495);
    expect(roundMinutes(482, 5)).toBe(480);
    expect(roundMinutes(483, 5)).toBe(485);
    expect(roundMinutes(483, 6)).toBe(486);
    expect(roundMinutes(482, 6)).toBe(480);
  });

  it("rounds a duration to whole minutes first (30 s up)", () => {
    expect(timesheetMinutes(H(8) + 29_999, 0)).toBe(480);
    expect(timesheetMinutes(H(8) + 30_000, 0)).toBe(481);
    expect(timesheetMinutes(-5, 0)).toBe(0);
    // 6-minute rounding gives exact tenths.
    expect(formatDecimalHours(timesheetMinutes(H(8, 44), 6))).toBe("8.70");
  });
});

describe("the countdown", () => {
  it("counts down as H:MM:SS, rounding up to reach zero exactly at the target", () => {
    expect(formatCountdown(H(3, 12) + 40_000, 0)).toBe("3:12:40");
    expect(formatCountdown(H(3, 12) + 39_001, 0)).toBe("3:12:40");
    expect(formatCountdown(1, 0)).toBe("0:00:01");
    expect(formatCountdown(0, 0)).toBe("0:00:00");
    expect(formatCountdown(H(3, 12) + 1, 0, false)).toBe("3:13");
  });

  it("counts overtime up with a plus", () => {
    expect(formatCountdown(0, H(0, 12) + 40_999)).toBe("+0:12:40");
    expect(formatCountdown(0, H(1), false)).toBe("+1:00");
  });

  it("describes balances", () => {
    expect(describeBalance(H(0, 20))).toBe("0:20 ahead");
    expect(describeBalance(-H(1, 5))).toBe("1:05 behind");
    expect(describeBalance(20_000)).toBe("even");
    expect(formatSignedHm(H(0, 20))).toBe("+0:20");
    expect(formatSignedHm(-H(0, 20))).toBe(`${MINUS}0:20`);
    expect(spokenDuration(H(6, 12))).toBe("6 hours 12 minutes");
    expect(spokenDuration(H(1))).toBe("1 hour");
    expect(spokenDuration(0)).toBe("0 minutes");
  });

  it("shows wall-clock times in the punch zone, 24 or 12 hour", () => {
    const t = at(MON, "18:05");
    expect(formatClock(t, ZONE)).toBe("18:05");
    expect(formatClock(t, ZONE, "12")).toBe("6:05 pm");
    expect(formatClock(at(MON, "00:30"), ZONE, "12")).toBe("12:30 am");
    expect(formatClock(t, "UTC")).toBe("17:05");
  });
});

describe("timesheet export", () => {
  const prefs = DEFAULT_DISPLAY;

  it("exports worked plus lunch as decimal hours", () => {
    const t = compute(
      day(MON, {
        segments: [seg(MON, "09:00", "12:30"), seg(MON, "13:00", "17:45")],
        absences: [lunch(MON, "12:30", "13:00")],
      }),
      at(MON, "18:00"),
    );
    expect(exportCell(t, prefs)).toBe("8.75");
    expect(exportCell(t, { ...prefs, hoursFormat: "hm" })).toBe("8:45");
  });

  it("exports PTO, holidays and days off as blank", () => {
    const ptoDay = compute(day(MON, {}, { override: pto() }), at(TUE, "09:00"));
    expect(ptoDay.creditedMs).toBe(H(9));
    expect(exportCell(ptoDay, prefs)).toBe("");
    const sat = compute(day(SAT), at("2026-12-06", "09:00"));
    expect(exportCell(sat, prefs)).toBe("");
  });

  it("sums the rounded days, not the raw total", () => {
    const a = compute(day(MON, { segments: [seg(MON, "09:00", "17:07")] }), at(MON, "18:00"));
    const b = compute(day(TUE, { segments: [seg(TUE, "09:00", "17:07")] }), at(TUE, "18:00"));
    const fifteen = { ...prefs, rounding: 15 as const };
    expect(exportCell(a, fifteen)).toBe("8.00");
    expect(sumExportMinutes([a, b], fifteen)).toBe(960);
  });
});

describe("overrides", () => {
  it("creates sensible defaults per type", () => {
    expect(defaultOverride("pto", 540)).toMatchObject({
      targetMinutes: null,
      creditedMinutes: 540,
    });
    expect(defaultOverride("holiday", 540)).toMatchObject({ targetMinutes: 0, creditedMinutes: 0 });
    expect(defaultOverride("custom", 540)).toMatchObject({
      targetMinutes: 540,
      creditedMinutes: 0,
    });
    expect(effectiveTargetMinutes(540, defaultOverride("holiday", 540))).toBe(0);
    expect(effectiveTargetMinutes(540, defaultOverride("sick", 540))).toBe(540);
  });
});

describe("review answers", () => {
  it("offers zero, scheduled end and last seen, valid and distinct", () => {
    const start = at(MON, "09:00");
    const opts = reviewEndOptions({
      segmentStart: start,
      zeroAt: at(MON, "18:00"),
      scheduledEnd: at(MON, "18:00"),
      lastSeenAt: at(MON, "16:10"),
      now: at(TUE, "08:00"),
    });
    expect(opts).toEqual([
      { kind: "zero", at: at(MON, "18:00") },
      { kind: "last_seen", at: at(MON, "16:10") },
    ]);
    expect(
      reviewEndOptions({
        segmentStart: start,
        zeroAt: null,
        scheduledEnd: at(MON, "08:00"),
        lastSeenAt: null,
        now: at(TUE, "08:00"),
      }),
    ).toEqual([]);
  });
});

describe("validation", () => {
  const now = at(MON, "15:00");
  const day1 = [
    { id: "s1", start: at(MON, "09:00"), end: at(MON, "12:00") },
    { id: "a1", start: at(MON, "12:00"), end: at(MON, "12:30") },
    { id: "s2", start: at(MON, "12:30"), end: null },
  ];

  it("refuses end-before-start, future times and overlaps", () => {
    expect(
      checkInterval({ id: "n", start: at(MON, "08:00"), end: at(MON, "07:00") }, [], now),
    ).toBe("end_before_start");
    expect(checkInterval({ id: "n", start: at(MON, "16:00"), end: null }, [], now)).toBe("future");
    expect(
      checkInterval({ id: "n", start: at(MON, "11:00"), end: at(MON, "11:30") }, day1, now),
    ).toBe("overlap");
    // An open segment runs until now.
    expect(
      findOverlap({ id: "n", start: at(MON, "14:00"), end: at(MON, "14:10") }, day1, now)?.id,
    ).toBe("s2");
  });

  it("accepts touching intervals and editing an interval in place", () => {
    expect(
      checkInterval({ id: "n", start: at(MON, "08:00"), end: at(MON, "09:00") }, day1, now),
    ).toBeNull();
    expect(
      checkInterval({ id: "s1", start: at(MON, "08:30"), end: at(MON, "12:00") }, day1, now),
    ).toBeNull();
  });

  it("tolerates a minute of clock skew and marks late punches", () => {
    expect(checkInterval({ id: "n", start: now + 30_000, end: null }, [], now)).toBeNull();
    expect(isLatePunch(now, now + 10 * 60_000)).toBe(false);
    expect(isLatePunch(now, now + 10 * 60_000 + 1)).toBe(true);
  });
});
