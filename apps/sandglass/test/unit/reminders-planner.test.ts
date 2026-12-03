import { describe, expect, it } from "vitest";
import {
  DEFAULT_PAY_PERIOD,
  DEFAULT_REMINDERS,
  DEFAULT_SCHEDULE,
  type Instant,
  type ReminderKind,
  type WorkDay,
  workDayWindow,
} from "../../src/shared/domain";
import {
  inQuietHours,
  nextWallTime,
  planReminders,
  type ReminderPlanInput,
  sentKey,
} from "../../src/shared/reminders/planner";
import { absence, at, compute, day, FRI, lunch, pto, SAT, seg, TUE, ZONE } from "./domain-fixtures";

function input(d: WorkDay, now: Instant, extra: Partial<ReminderPlanInput> = {}) {
  return {
    now,
    enabled: { ...DEFAULT_REMINDERS, still_out: true },
    quietHours: { start: "21:30", end: "07:00" },
    pausedUntil: null,
    timeZone: ZONE,
    rolloverHour: 4,
    schedule: DEFAULT_SCHEDULE,
    payPeriod: DEFAULT_PAY_PERIOD,
    clockFormat: "24",
    today: { day: d, totals: compute(d, now), window: workDayWindow(d.date, ZONE) },
    openElsewhere: false,
    sent: new Set<string>(),
    ...extra,
  } satisfies ReminderPlanInput;
}

const kinds = (plan: { due: { kind: ReminderKind }[] }) => plan.due.map((r) => r.kind);

describe("forgot to clock in", () => {
  it("is due 15 minutes after the scheduled start and not before", () => {
    const d = day(TUE);
    const early = planReminders(input(d, at(TUE, "09:10")));
    expect(early.due).toEqual([]);
    expect(early.nextAt).toBe(at(TUE, "09:15"));

    const plan = planReminders(input(d, at(TUE, "09:15")));
    expect(kinds(plan)).toEqual(["clock_in"]);
    expect(plan.due[0]?.key).toBe(TUE);
    expect(plan.due[0]?.payload.body).toContain("09:00");
    expect(plan.due[0]?.payload.actions?.[0]?.url).toBe("/now?do=clock_in");
  });

  it("is not sent twice, on an override, on a day off, or after clocking in", () => {
    const now = at(TUE, "09:30");
    expect(
      planReminders(input(day(TUE), now, { sent: new Set([sentKey("clock_in", TUE)]) })).due,
    ).toEqual([]);
    expect(planReminders(input(day(TUE, {}, { override: pto() }), now)).due).toEqual([]);
    expect(planReminders(input(day(SAT), at(SAT, "09:30"))).due).toEqual([]);
    expect(
      kinds(planReminders(input(day(TUE, { segments: [seg(TUE, "09:20", null)] }), now))),
    ).not.toContain("clock_in");
    expect(planReminders(input(day(TUE), now, { openElsewhere: true })).due).toEqual([]);
  });

  it("is switched off with its toggle and expires at the scheduled end", () => {
    const off = { ...DEFAULT_REMINDERS, clock_in: false };
    expect(planReminders(input(day(TUE), at(TUE, "09:30"), { enabled: off })).due).toEqual([]);
    expect(planReminders(input(day(TUE), at(TUE, "18:30"))).due).toEqual([]);
  });
});

describe("lunch and stepping out", () => {
  it("an ordinary step-out is still out after an hour", () => {
    const d = day(TUE, {
      segments: [seg(TUE, "09:00", "14:00")],
      absences: [absence(TUE, "14:00", null)],
    });
    expect(kinds(planReminders(input(d, at(TUE, "15:00"))))).toEqual(["still_out"]);
  });

  it("lunch is over when the allowance runs out", () => {
    const d = day(TUE, {
      segments: [seg(TUE, "09:00", "12:00")],
      absences: [lunch(TUE, "12:00", null)],
    });
    const before = planReminders(input(d, at(TUE, "12:20")));
    expect(before.due).toEqual([]);
    expect(before.nextAt).toBe(at(TUE, "12:25")); // the 5-minute recheck while away
    const plan = planReminders(input(d, at(TUE, "12:30")));
    expect(kinds(plan)).toEqual(["lunch_over"]);
    expect(plan.due[0]?.payload.body).toContain("0:30");
  });

  it("a Friday lunch has no allowance, so no lunch-over, but still out after an hour", () => {
    const d = day(FRI, {
      segments: [seg(FRI, "09:00", "11:00")],
      absences: [lunch(FRI, "11:00", null)],
    });
    expect(planReminders(input(d, at(FRI, "11:45"))).due).toEqual([]);
    expect(kinds(planReminders(input(d, at(FRI, "12:00"))))).toEqual(["still_out"]);
  });
});

describe("day complete and still clocked in", () => {
  const working = day(TUE, {
    segments: [seg(TUE, "09:00", "12:00"), seg(TUE, "12:30", null)],
    absences: [lunch(TUE, "12:00", "12:30")],
  });

  it("predicts zero while working and fires at it", () => {
    const plan = planReminders(input(working, at(TUE, "15:00")));
    expect(plan.due).toEqual([]);
    expect(plan.nextAt).toBe(at(TUE, "15:05"));
    const zero = planReminders(input(working, at(TUE, "18:00")));
    expect(kinds(zero)).toEqual(["day_complete"]);
  });

  it("asks an hour past zero, then once more at 21:00", () => {
    const sent = new Set([sentKey("day_complete", TUE)]);
    const first = planReminders(input(working, at(TUE, "19:00"), { sent }));
    expect(kinds(first)).toEqual(["still_clocked_in"]);
    expect(first.due[0]?.key).toBe(`${TUE}:1`);
    expect(first.due[0]?.payload.body).toContain("18:00");
    sent.add(sentKey("still_clocked_in", `${TUE}:1`));
    const late = planReminders(input(working, at(TUE, "21:00"), { sent }));
    expect(late.due.map((r) => r.key)).toEqual([`${TUE}:2`]);
  });

  it("day complete goes stale after an hour", () => {
    const plan = planReminders(input(working, at(TUE, "19:30")));
    expect(kinds(plan)).toEqual(["still_clocked_in"]);
  });

  it("nothing once the day is done", () => {
    const done = day(TUE, { segments: [seg(TUE, "09:00", "18:00")] });
    expect(planReminders(input(done, at(TUE, "19:30"))).due).toEqual([]);
  });
});

describe("timesheet due", () => {
  it("16:00 on the period's due date (23 Nov – 6 Dec is due Thu 10 Dec)", () => {
    const THU = "2026-12-10";
    const d = day(THU, { segments: [seg(THU, "09:00", "13:00")] });
    const plan = planReminders(input(d, at(THU, "16:00")));
    expect(kinds(plan)).toEqual(["timesheet_due"]);
    expect(plan.due[0]?.key).toBe("2026-11-23");
    expect(plan.due[0]?.payload.url).toBe("/timesheet/2026-11-23");
  });

  it("not on the period's last working day, unless that is the due date", () => {
    const d = day(FRI, { segments: [seg(FRI, "09:00", "13:00")] });
    expect(kinds(planReminders(input(d, at(FRI, "16:00"))))).not.toContain("timesheet_due");
    const sameDay = { ...DEFAULT_PAY_PERIOD, paydayOffsetDays: 0 };
    const SUN = "2026-12-06";
    const plan = planReminders(input(day(SUN), at(SUN, "16:00"), { payPeriod: sameDay }));
    expect(kinds(plan)).toEqual(["timesheet_due"]);
  });
});

describe("quiet hours and pause", () => {
  it("knows quiet hours across midnight", () => {
    const q = { start: "21:30", end: "07:00" };
    expect(inQuietHours(at(TUE, "22:00"), q, ZONE)).toBe(true);
    expect(inQuietHours(at(TUE, "06:59"), q, ZONE)).toBe(true);
    expect(inQuietHours(at(TUE, "07:00"), q, ZONE)).toBe(false);
    expect(inQuietHours(at(TUE, "12:00"), { start: "12:00", end: "13:00" }, ZONE)).toBe(true);
    expect(inQuietHours(at(TUE, "12:00"), { start: "12:00", end: "12:00" }, ZONE)).toBe(false);
    expect(nextWallTime(at(TUE, "22:00"), "07:00", ZONE)).toBe(at("2026-12-02", "07:00"));
  });

  it("holds reminders in quiet hours and wakes at their end", () => {
    const d = day(TUE);
    const plan = planReminders(
      input(d, at(TUE, "09:30"), { quietHours: { start: "09:00", end: "10:00" } }),
    );
    expect(plan.due).toEqual([]);
    expect(plan.nextAt).toBe(at(TUE, "10:00"));
  });

  it("a wakeup that lands in quiet hours moves to their end", () => {
    const done = day(TUE, { segments: [seg(TUE, "09:00", "18:00")] });
    const plan = planReminders(input(done, at(TUE, "20:00")));
    // The rollover (04:00) is inside 21:30–07:00, so the next look is 07:00.
    expect(plan.nextAt).toBe(at("2026-12-02", "07:00"));
  });

  it("pause until a date holds everything through that date", () => {
    const plan = planReminders(input(day(TUE), at(TUE, "09:30"), { pausedUntil: FRI }));
    expect(plan.due).toEqual([]);
    expect(plan.nextAt).toBe(at(SAT, "04:00"));
    expect(
      kinds(planReminders(input(day(TUE), at(TUE, "09:30"), { pausedUntil: "2026-11-30" }))),
    ).toEqual(["clock_in"]);
  });

  it("is woken at the latest by the rollover", () => {
    const sent = new Set([sentKey("clock_in", TUE)]);
    const plan = planReminders(
      input(day(TUE), at(TUE, "12:00"), { sent, quietHours: { start: "00:00", end: "00:00" } }),
    );
    expect(plan.nextAt).toBe(at("2026-12-02", "04:00"));
  });

  it("uses 12-hour clocks when asked", () => {
    const plan = planReminders(input(day(TUE), at(TUE, "09:15"), { clockFormat: "12" }));
    expect(plan.due[0]?.payload.body).toContain("9:00 am");
  });
});
