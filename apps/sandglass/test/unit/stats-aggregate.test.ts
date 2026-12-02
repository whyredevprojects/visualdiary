import { addDays } from "@workspace/dates";
import { describe, expect, it } from "vitest";
import { DEFAULT_SCHEDULE, UNTAGGED, type WorkDay } from "../../src/shared/domain";
import {
  type AggregateOptions,
  aggregateStats,
  chunkDates,
  type StatsDayInput,
  tagUsage,
} from "../../src/shared/stats/aggregate";
import {
  absence,
  at,
  compute,
  day,
  ERRAND_TAG,
  H,
  LUNCH_TAG,
  lunch,
  MON,
  pto,
  seg,
  TUE,
} from "./domain-fixtures";

const WED = "2026-12-02";
const THU = "2026-12-03";
const APPT = "tag-appt";

/** Wed 2 Dec 2026, 12:00 Amsterdam: Mon and Tue are done, Wednesday is running. */
const NOW = at(WED, "12:00");

function opts(extra: Partial<AggregateOptions> = {}): AggregateOptions {
  return {
    today: WED,
    now: NOW,
    trackingSince: "2026-11-01",
    weekStartsOn: 1,
    granularity: "day",
    rolloverHour: 4,
    schedule: DEFAULT_SCHEDULE,
    ...extra,
  };
}

const input = (d: WorkDay, now = NOW): StatsDayInput => ({ day: d, totals: compute(d, now) });

/** The week of 30 Nov 2026 (Mon–Sun). */
function week(): StatsDayInput[] {
  return [
    // Mon: 09:00–18:00 with a 30-minute lunch fully covered, plus a 20-minute errand.
    input(
      day(
        MON,
        {
          segments: [
            seg(MON, "09:00", "12:30"),
            seg(MON, "13:00", "15:00"),
            seg(MON, "15:20", "18:20"),
          ],
          absences: [
            lunch(MON, "12:30", "13:00"),
            absence(MON, "15:00", "15:20", { tagId: ERRAND_TAG }),
          ],
        },
        { closedAt: at(MON, "18:20") },
      ),
    ),
    // Tue: 08:30–17:00, a 45-minute lunch (15 lost) and leaves early for an appointment.
    input(
      day(
        TUE,
        {
          segments: [seg(TUE, "08:30", "12:00"), seg(TUE, "12:45", "17:00")],
          absences: [lunch(TUE, "12:00", "12:45")],
        },
        { closedAt: at(TUE, "17:00"), shortfallTagId: APPT },
      ),
    ),
    // Wed: clocked in at 09:10, still working.
    input(day(WED, { segments: [seg(WED, "09:10", null)] })),
    input(day(THU)),
    input(day(addDays(THU, 1))),
    input(day(addDays(THU, 2))),
    input(day(addDays(THU, 3))),
  ];
}

describe("aggregateStats: a week by day", () => {
  const agg = aggregateStats(week(), opts());

  it("counts only closed, elapsed days in the headline numbers", () => {
    const s = agg.summary;
    // Mon: 3:30 + 2:00 + 3:00 + 0:30 lunch = 9:00. Tue: 3:30 + 4:15 + 0:30 = 8:15.
    expect(s.creditedMs).toBe(H(17, 15));
    expect(s.targetMs).toBe(H(18));
    expect(s.balanceMs).toBe(-H(0, 45));
    expect(s.lostMs).toBe(H(0, 35)); // 20 errand + 15 lunch overrun
    expect(s.lostShare).toBeCloseTo(35 / (18 * 60));
    expect(s.workingDays).toBe(2);
    expect(s.daysOnTarget).toBe(1);
    expect(s.rangeTargetMs).toBe(H(40));
    expect(s.todayOpen).toBe(true);
  });

  it("draws one bucket per day with its status", () => {
    expect(agg.buckets.map((b) => b.status)).toEqual([
      "counted",
      "counted",
      "open",
      "future",
      "future",
      "future",
      "future",
    ]);
    const [, tue, wed, thu] = agg.buckets;
    expect(tue?.shortfallMs).toBe(H(0, 45));
    expect(wed?.creditedMs).toBe(H(2, 50));
    expect(wed?.shortfallMs).toBe(0);
    expect(thu).toMatchObject({ targetMs: H(9), creditedMs: 0 });
  });

  it("runs the balance through counted days only", () => {
    expect(agg.balanceLine).toEqual([
      { key: MON, balanceMs: 0 },
      { key: TUE, balanceMs: -H(0, 45) },
    ]);
  });

  it("ranks lost time by tag with counts, and keeps tagged shortfall apart", () => {
    expect(agg.lostByTag).toEqual([
      {
        tagId: ERRAND_TAG,
        lostMs: H(0, 20),
        count: 1,
        avgMs: H(0, 20),
        shortfallMs: 0,
        shortfallDays: 0,
      },
      {
        tagId: LUNCH_TAG,
        lostMs: H(0, 15),
        count: 1,
        avgMs: H(0, 15),
        shortfallMs: 0,
        shortfallDays: 0,
      },
      { tagId: APPT, lostMs: 0, count: 0, avgMs: 0, shortfallMs: H(0, 45), shortfallDays: 1 },
    ]);
  });

  it("summarises lunch, start times and weekdays", () => {
    expect(agg.lunch).toEqual({
      eligibleDays: 2,
      takenDays: 2,
      avgLengthMs: H(0, 37) + 30_000,
      overruns: 1,
      overrunMs: H(0, 15),
    });
    expect(agg.times).toMatchObject({
      days: 2,
      avgStartMin: 8 * 60 + 45,
      avgExpectedStartMin: 9 * 60,
      lateStarts: 0,
      avgFinishMin: 17 * 60 + 40,
    });
    expect(agg.byWeekday.map((w) => [w.weekday, w.days, w.avgCreditedMs])).toEqual([
      [1, 1, H(9)],
      [2, 1, H(8, 15)],
    ]);
  });

  it("keeps records", () => {
    expect(agg.records).toMatchObject({
      longestDay: { date: MON, creditedMs: H(8, 30) },
      longestStretch: { date: TUE, ms: H(4, 15) },
      earliestStart: { date: TUE, minutes: 8 * 60 + 30 },
      totalWorkedMs: H(16, 15),
      balanceMs: -H(0, 45),
    });
  });
});

describe("aggregateStats: edge cases", () => {
  it("ignores days before tracking started", () => {
    const agg = aggregateStats(week(), opts({ trackingSince: TUE }));
    expect(agg.buckets[0]?.status).toBe("untracked");
    expect(agg.summary.workingDays).toBe(1);
    expect(agg.summary.rangeTargetMs).toBe(H(31));
  });

  it("counts today once it is closed", () => {
    const wed = day(
      WED,
      { segments: [seg(WED, "09:00", "11:00")] },
      { closedAt: at(WED, "11:00") },
    );
    const agg = aggregateStats([input(wed)], opts());
    expect(agg.summary).toMatchObject({ todayOpen: false, creditedMs: H(2), shortfallMs: H(7) });
  });

  it("credits PTO and counts missed days as a full shortfall, untagged lost stays apart", () => {
    const later = at(addDays(WED, 1), "12:00");
    const days = [
      input(day(MON, {}, { override: pto() }), later),
      input(day(TUE), later),
      input(
        day(
          WED,
          {
            segments: [seg(WED, "09:00", "13:00"), seg(WED, "14:00", "19:00")],
            absences: [absence(WED, "13:00", "14:00")],
          },
          { closedAt: at(WED, "19:00") },
        ),
        later,
      ),
    ];
    const agg = aggregateStats(days, opts({ today: THU, now: later }));
    expect(agg.summary).toMatchObject({
      creditedMs: H(18),
      targetMs: H(27),
      balanceMs: -H(9),
      daysOnTarget: 2,
    });
    expect(agg.buckets[0]?.override).toBe("pto");
    // The Wednesday hour was not lunch (no allowance drawn): lost, untagged.
    expect(agg.lostByTag).toEqual([
      { tagId: UNTAGGED, lostMs: H(1), count: 1, avgMs: H(1), shortfallMs: 0, shortfallDays: 0 },
    ]);
  });

  it("groups days into weeks for year and all time", () => {
    const days = week();
    const agg = aggregateStats(days, opts({ granularity: "week" }));
    expect(agg.buckets).toHaveLength(1);
    expect(agg.buckets[0]).toMatchObject({
      key: MON,
      from: MON,
      to: addDays(THU, 3),
      status: "open",
      // Mon + Tue + Wed so far; future days add nothing.
      targetMs: H(27),
      creditedMs: H(17, 15) + H(2, 50),
    });
    expect(agg.balanceLine).toEqual([{ key: MON, balanceMs: -H(0, 45) }]);
  });

  it("starts weekday rows on the configured week start", () => {
    const sun = "2026-11-29";
    const days = [
      input(day(sun, { segments: [seg(sun, "10:00", "12:00")] }, { closedAt: at(sun, "12:00") })),
      ...week().slice(0, 2),
    ];
    const agg = aggregateStats(days, opts({ weekStartsOn: 7 }));
    expect(agg.byWeekday.map((w) => w.weekday)).toEqual([7, 1, 2]);
  });
});

describe("tagUsage", () => {
  it("counts every tagged absence and tagged shortfall, today included", () => {
    const days = week();
    const wed = day(WED, {
      segments: [seg(WED, "09:00", "10:00"), seg(WED, "10:30", null)],
      absences: [absence(WED, "10:00", "10:30", { tagId: ERRAND_TAG })],
    });
    days[2] = input(wed);
    const usage = tagUsage(days, { today: WED, now: NOW, trackingSince: "2026-11-01" });
    const by = Object.fromEntries(usage.map((u) => [u.tagId, u]));
    expect(by[LUNCH_TAG]).toEqual({ tagId: LUNCH_TAG, uses: 2, lostMs: H(0, 15), shortfallMs: 0 });
    expect(by[ERRAND_TAG]).toEqual({
      tagId: ERRAND_TAG,
      uses: 2,
      lostMs: H(0, 50),
      shortfallMs: 0,
    });
    expect(by[APPT]).toEqual({ tagId: APPT, uses: 1, lostMs: 0, shortfallMs: H(0, 45) });
  });
});

describe("chunkDates", () => {
  it("splits a range into bounded chunks", () => {
    expect(chunkDates("2026-01-01", "2026-01-10", 4)).toEqual([
      { from: "2026-01-01", to: "2026-01-04" },
      { from: "2026-01-05", to: "2026-01-08" },
      { from: "2026-01-09", to: "2026-01-10" },
    ]);
    expect(chunkDates("2026-01-01", "2026-01-01", 400)).toHaveLength(1);
  });
});
