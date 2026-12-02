import { addDays, datesBetween } from "@workspace/dates";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PAY_PERIOD,
  DEFAULT_SCHEDULE,
  emptyWorkDay,
  expectedStartAt,
  finishAt,
  lastWorkingDayOfPeriod,
  leaveEvenAt,
  payPeriodByKey,
  payPeriodContaining,
  payPeriodsBetween,
  scheduledEndAt,
  scheduledTargetMinutes,
  shiftPayPeriod,
  summarizeDays,
  weekLine,
  weeklyTargetMinutes,
} from "../../src/shared/domain";
import { at, compute, day, H, lunch, MON, pto, seg, TUE, ZONE } from "./domain-fixtures";

describe("schedule", () => {
  it("defaults to Mon–Thu 9:00, Fri 4:00, weekends off: 40:00 a week", () => {
    const week = datesBetween(MON, addDays(MON, 6)).map((d) =>
      scheduledTargetMinutes(DEFAULT_SCHEDULE, d),
    );
    expect(week).toEqual([540, 540, 540, 540, 240, 0, 0]);
    expect(weeklyTargetMinutes(DEFAULT_SCHEDULE)).toBe(2400);
  });

  it("puts the scheduled end at start + target (lunch is credited)", () => {
    expect(expectedStartAt(DEFAULT_SCHEDULE, MON, ZONE)).toBe(at(MON, "09:00"));
    expect(scheduledEndAt(DEFAULT_SCHEDULE, MON, ZONE, 540)).toBe(at(MON, "18:00"));
  });
});

describe("pay periods", () => {
  const cfg = DEFAULT_PAY_PERIOD;

  it("derives the user's current period and payday", () => {
    expect(payPeriodContaining("2026-12-02", cfg)).toEqual({
      start: "2026-11-23",
      end: "2026-12-06",
      payday: "2026-12-10",
    });
  });

  it("derives the previous period (paid Thu 26 Nov)", () => {
    expect(payPeriodContaining("2026-11-22", cfg)).toEqual({
      start: "2026-11-09",
      end: "2026-11-22",
      payday: "2026-11-26",
    });
    expect(payPeriodContaining("2026-11-09", cfg).start).toBe("2026-11-09");
  });

  it("works before the anchor and across years", () => {
    expect(payPeriodContaining("2026-11-08", cfg).start).toBe("2026-10-26");
    const p = payPeriodContaining("2027-01-01", cfg);
    expect(p).toEqual({ start: "2026-12-21", end: "2027-01-03", payday: "2027-01-07" });
  });

  it("shifts, looks up by key and lists periods", () => {
    const cur = payPeriodContaining("2026-12-02", cfg);
    expect(shiftPayPeriod(cur, 1, cfg).start).toBe("2026-12-07");
    expect(shiftPayPeriod(cur, -2, cfg).start).toBe("2026-10-26");
    expect(payPeriodByKey("2026-12-07", cfg)?.end).toBe("2026-12-20");
    expect(payPeriodByKey("2026-12-08", cfg)).toBeNull();
    expect(payPeriodsBetween("2026-11-20", "2026-12-08", cfg).map((p) => p.start)).toEqual([
      "2026-11-09",
      "2026-11-23",
      "2026-12-07",
    ]);
  });

  it("supports weekly, semi-monthly and monthly periods", () => {
    expect(payPeriodContaining("2026-12-02", { ...cfg, kind: "weekly" }).start).toBe("2026-11-30");
    const semi = { ...cfg, kind: "semi_monthly" as const, paydayOffsetDays: 0 };
    expect(payPeriodContaining("2026-02-15", semi)).toMatchObject({
      start: "2026-02-01",
      end: "2026-02-15",
    });
    expect(payPeriodContaining("2026-02-16", semi)).toMatchObject({
      start: "2026-02-16",
      end: "2026-02-28",
    });
    expect(payPeriodContaining("2028-02-20", { ...cfg, kind: "monthly" })).toMatchObject({
      start: "2028-02-01",
      end: "2028-02-29",
      payday: "2028-03-04",
    });
  });

  it("finds the last working day of a period (timesheet due)", () => {
    const cur = payPeriodContaining("2026-12-02", cfg);
    expect(lastWorkingDayOfPeriod(cur, DEFAULT_SCHEDULE)).toBe("2026-12-04");
  });
});

describe("balances and the week line", () => {
  const monShort = compute(
    day(MON, { segments: [seg(MON, "09:00", "17:40")] }, { closedAt: at(MON, "17:40") }),
    at(TUE, "12:00"),
  );

  it("sums a range", () => {
    const tue = compute(day(TUE, { segments: [seg(TUE, "09:00", "18:30")] }), at(TUE, "18:30"));
    const s = summarizeDays([monShort, tue]);
    expect(s.targetMs).toBe(H(18));
    expect(s.creditedMs).toBe(H(18, 10));
    expect(s.balanceMs).toBe(H(0, 10));
    expect(s.workingDays).toBe(2);
    expect(s.daysOnTarget).toBe(1);
    expect(s.overtimeMs).toBe(H(0, 30));
    expect(s.shortfallMs).toBe(H(0, 20));
  });

  it("puts Monday's short day behind, and doesn't count an unfinished today against you", () => {
    const tue = compute(day(TUE, { segments: [seg(TUE, "09:00", null)] }), at(TUE, "12:00"));
    const rest = ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"].map((d) =>
      compute(emptyWorkDay(d, ZONE, scheduledTargetMinutes(DEFAULT_SCHEDULE, d)), at(TUE, "12:00")),
    );
    const line = weekLine([monShort, tue, ...rest], TUE);
    expect(line.targetMs).toBe(H(40));
    expect(line.creditedMs).toBe(H(11, 40));
    expect(line.priorBalanceMs).toBe(-H(0, 20));
    expect(line.aheadMs).toBe(-H(0, 20));
  });

  it("shows the finish time and the even-for-the-week time", () => {
    const now = at(TUE, "12:00");
    const tue = compute(day(TUE, { segments: [seg(TUE, "09:00", null)] }), now);
    expect(finishAt(tue, now)).toBe(at(TUE, "18:00"));
    expect(leaveEvenAt(tue, -H(0, 20), now)).toBe(at(TUE, "18:20"));
    expect(leaveEvenAt(tue, H(0, 30), now)).toBe(at(TUE, "17:30"));
    expect(leaveEvenAt(tue, 0, now)).toBeNull();
  });

  it("ignores days before tracking started", () => {
    const tue = compute(day(TUE, { segments: [seg(TUE, "09:00", null)] }), at(TUE, "12:00"));
    expect(weekLine([monShort, tue], TUE, TUE).priorBalanceMs).toBe(0);
  });

  it("keeps the week balance honest with PTO and a long lunch", () => {
    const now = at("2026-12-03", "09:00");
    const mon = compute(day(MON, {}, { override: pto() }), now);
    const tue = compute(
      day(TUE, {
        segments: [seg(TUE, "09:00", "12:00"), seg(TUE, "13:00", "18:30")],
        absences: [lunch(TUE, "12:00", "13:00")],
      }),
      now,
    );
    const line = weekLine([mon, tue], "2026-12-03");
    expect(line.priorBalanceMs).toBe(0);
    expect(tue.lostMs).toBe(H(0, 30));
  });
});
