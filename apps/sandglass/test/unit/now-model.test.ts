import { describe, expect, it } from "vitest";
import type { TagDto, WorkDayDto } from "../../src/shared/api/common";
import { formatClock, scheduledEndAt, type WeekSchedule } from "../../src/shared/domain";
import { earlierOptions } from "../../src/shared/now/earlier";
import {
  actionsFor,
  chargeOf,
  deepLinkConfirmText,
  deepLinkProblem,
  deepLinkRunsAtOnce,
  FINAL_MS,
  finishLineText,
  formatMinSec,
  heatOf,
  heroStateOf,
  instantOnWorkDate,
  isAfterHours,
  isStrike,
  lunchTimerOf,
  punchForDeepLink,
  punchToastText,
  ringValueOf,
  shortDayMessage,
  stockLabelOf,
  stockWords,
  strikeText,
  titleOf,
} from "../../src/shared/now/model";
import { timelineBlocks } from "../../src/shared/now/timeline";
import {
  absence,
  at,
  compute,
  day,
  ERRAND_TAG,
  FRI,
  H,
  lunch,
  pto,
  SAT,
  seg,
  TUE,
  ZONE,
} from "./domain-fixtures";

const M = 60_000;

describe("hero state and heat", () => {
  it("is cold before clocking in and fills with credit", () => {
    const empty = compute(day(TUE), at(TUE, "08:00"));
    expect(heroStateOf(empty)).toBe("ready");
    expect(heatOf(empty)).toBe(0);
    expect(chargeOf(empty)).toBe(1);
    expect(ringValueOf(empty)).toBe(100);

    const working = compute(day(TUE, { segments: [seg(TUE, "09:00", null)] }), at(TUE, "13:30"));
    expect(heroStateOf(working)).toBe("working");
    expect(heatOf(working)).toBe(0.5);
    expect(ringValueOf(working)).toBe(50);
    expect(chargeOf(working)).toBe(0.5);
  });

  it("closes the ring whole at zero and leaves an empty day off empty", () => {
    const d = day(TUE, { segments: [seg(TUE, "09:00", null)] });
    expect(ringValueOf(compute(d, at(TUE, "18:00")))).toBe(100);
    expect(chargeOf(compute(d, at(TUE, "18:12")))).toBe(0);
    const off = compute(day(SAT), at(SAT, "10:00"));
    expect(off.targetMs).toBe(0);
    expect(ringValueOf(off)).toBe(0);
    expect(chargeOf(off)).toBe(0);
    expect(heroStateOf(off)).toBe("away");
  });

  it("enters the last stretch, then overtime", () => {
    const d = day(TUE, { segments: [seg(TUE, "09:00", null)] });
    expect(heroStateOf(compute(d, at(TUE, "17:29")))).toBe("working");
    const final = compute(d, at(TUE, "17:30"));
    expect(final.remainingMs).toBe(FINAL_MS);
    expect(heroStateOf(final)).toBe("final");
    const over = compute(d, at(TUE, "18:12"));
    expect(heroStateOf(over)).toBe("over");
    expect(heatOf(over)).toBe(1);
  });

  it("shows lunch and away, and a closed day by its outcome", () => {
    const atLunch = compute(
      day(TUE, { segments: [seg(TUE, "09:00", "12:00")], absences: [lunch(TUE, "12:00", null)] }),
      at(TUE, "12:10"),
    );
    expect(heroStateOf(atLunch)).toBe("lunch");
    const away = compute(
      day(TUE, {
        segments: [seg(TUE, "09:00", "12:00")],
        absences: [absence(TUE, "12:00", null)],
      }),
      at(TUE, "12:10"),
    );
    expect(heroStateOf(away)).toBe("away");
    const short = compute(
      day(TUE, { segments: [seg(TUE, "09:00", "15:00")] }, { closedAt: at(TUE, "15:00") }),
      at(TUE, "16:00"),
    );
    expect(heroStateOf(short)).toBe("away");
    const long = compute(
      day(TUE, { segments: [seg(TUE, "09:00", "19:00")] }, { closedAt: at(TUE, "19:00") }),
      at(TUE, "20:00"),
    );
    expect(heroStateOf(long)).toBe("over");
  });

  it("heats a day off fully once anything is worked", () => {
    const sat = compute(day(SAT, { segments: [seg(SAT, "10:00", null)] }), at(SAT, "10:30"));
    expect(sat.targetMs).toBe(0);
    expect(heatOf(sat)).toBe(1);
    expect(heroStateOf(sat)).toBe("over");
  });

  it("treats PTO credit as heat", () => {
    const leave = compute(day(TUE, {}, { override: pto() }), at(TUE, "10:00"));
    expect(heatOf(leave)).toBe(1);
  });
});

describe("titles and words", () => {
  it("puts the countdown in the tab title", () => {
    const d = day(TUE, { segments: [seg(TUE, "09:00", null)] });
    expect(titleOf(compute(d, at(TUE, "14:48")))).toBe("3:12 in hand");
    expect(titleOf(compute(d, at(TUE, "18:12")))).toBe("+0:12 extra");
    expect(titleOf(compute(day(TUE), at(TUE, "08:00")))).toBeNull();
    const done = compute(
      day(TUE, { segments: [seg(TUE, "09:00", "17:00")] }, { closedAt: at(TUE, "17:00") }),
      at(TUE, "17:01"),
    );
    expect(titleOf(done)).toBe("Wrapped");
    const made = compute(
      day(TUE, { segments: [seg(TUE, "09:00", "18:00")] }, { closedAt: at(TUE, "18:00") }),
      at(TUE, "18:01"),
    );
    expect(titleOf(made)).toBe("Day well spent");
    const atLunch = compute(
      day(TUE, { segments: [seg(TUE, "09:00", "12:00")], absences: [lunch(TUE, "12:00", null)] }),
      at(TUE, "12:10"),
    );
    expect(titleOf(atLunch)).toBe("5:50 in hand · lunch");
    const away = compute(
      day(TUE, {
        segments: [seg(TUE, "09:00", "12:00")],
        absences: [absence(TUE, "12:00", null)],
      }),
      at(TUE, "12:10"),
    );
    expect(titleOf(away)).toBe("6:00 on hold");
  });

  it("names the strike after the target", () => {
    expect(strikeText(9 * H(1))).toBe("Nine hours. Well spent.");
    expect(strikeText(4 * H(1))).toBe("Four hours. Well spent.");
    expect(strikeText(H(1))).toBe("One hour. Well spent.");
    expect(strikeText(H(7, 30))).toBe("Full day. Well spent.");
  });

  it("words the stock", () => {
    expect(stockWords(9 * H(1))).toBe("Nine hours");
    expect(stockWords(H(1))).toBe("One hour");
    expect(stockWords(12 * H(1))).toBe("Twelve hours");
    expect(stockWords(H(7, 30))).toBe("7:30");
    expect(stockWords(13 * H(1))).toBe("13:00");
    expect(stockWords(0)).toBe("0:00");
  });

  it("labels the digits", () => {
    const run = day(TUE, { segments: [seg(TUE, "09:00", null)] });
    expect(stockLabelOf(compute(day(TUE), at(TUE, "08:00")), false)).toBe("ready");
    expect(stockLabelOf(compute(run, at(TUE, "10:00")), false)).toBe("in hand");
    expect(stockLabelOf(compute(run, at(TUE, "18:12")), false)).toBe("extra");
    const lunchDay = day(TUE, {
      segments: [seg(TUE, "09:00", "12:00")],
      absences: [lunch(TUE, "12:00", null)],
    });
    const atLunch = compute(lunchDay, at(TUE, "12:10"));
    expect(stockLabelOf(atLunch, true)).toBe("in hand");
    expect(stockLabelOf(atLunch, false)).toBe("on hold");
    const away = compute(
      day(TUE, {
        segments: [seg(TUE, "09:00", "12:00")],
        absences: [absence(TUE, "12:00", null)],
      }),
      at(TUE, "12:10"),
    );
    expect(stockLabelOf(away, false)).toBe("on hold");
    const short = compute(
      day(TUE, { segments: [seg(TUE, "09:00", "15:00")] }, { closedAt: at(TUE, "15:00") }),
      at(TUE, "16:00"),
    );
    expect(stockLabelOf(short, false)).toBe("not used");
    const made = compute(
      day(TUE, { segments: [seg(TUE, "09:00", "18:00")] }, { closedAt: at(TUE, "18:00") }),
      at(TUE, "18:01"),
    );
    expect(stockLabelOf(made, false)).toBe("spent");
  });

  it("strikes for one minute after zero while working", () => {
    const d = day(TUE, { segments: [seg(TUE, "09:00", null)] });
    expect(isStrike(compute(d, at(TUE, "18:00")), at(TUE, "18:00"))).toBe(true);
    expect(isStrike(compute(d, at(TUE, "18:01")), at(TUE, "18:01"))).toBe(false);
  });

  it("formats short timers", () => {
    expect(formatMinSec(18 * M + 21_500)).toBe("18:22");
    expect(formatMinSec(18 * M + 21_500, false)).toBe("18:21");
    expect(formatMinSec(-5)).toBe("0:00");
  });

  it("words the toast", () => {
    expect(punchToastText("clock_in", "09:02", false)).toBe("Clocked in at 09:02");
    expect(punchToastText("lunch", "12:30", true)).toBe("Lunch at 12:30 (unpaid)");
    expect(punchToastText("done", "18:00", false)).toBe("Done for today at 18:00");
  });
});

describe("lunch timer", () => {
  it("drains the allowance, then counts the overrun", () => {
    const d = day(TUE, {
      segments: [seg(TUE, "09:00", "12:00")],
      absences: [lunch(TUE, "12:00", null)],
    });
    const t = lunchTimerOf(compute(d, at(TUE, "12:10")), at(TUE, "12:10"));
    expect(t).toMatchObject({ paid: true, leftMs: 20 * M, totalMs: 30 * M, overrunMs: 0 });
    expect(t?.value).toBeCloseTo(66.7, 1);
    const late = lunchTimerOf(compute(d, at(TUE, "12:45")), at(TUE, "12:45"));
    expect(late).toMatchObject({ paid: true, leftMs: 0, overrunMs: 15 * M, value: 0 });
  });

  it("is unpaid without an allowance (Friday)", () => {
    const d = day(FRI, {
      segments: [seg(FRI, "09:00", "11:00")],
      absences: [absence(FRI, "11:00", null, { kind: "lunch" })],
    });
    const t = lunchTimerOf(compute(d, at(FRI, "11:10")), at(FRI, "11:10"));
    expect(t).toMatchObject({ paid: false, overrunMs: 10 * M });
  });

  it("is absent when not at lunch", () => {
    const d = day(TUE, { segments: [seg(TUE, "09:00", null)] });
    expect(lunchTimerOf(compute(d, at(TUE, "10:00")), at(TUE, "10:00"))).toBeNull();
  });
});

describe("actions", () => {
  it("changes buttons with state", () => {
    expect(actionsFor(compute(day(TUE), at(TUE, "08:00")), true)).toMatchObject({
      primary: "clock_in",
      startedEarlier: true,
    });
    const working = compute(day(TUE, { segments: [seg(TUE, "09:00", null)] }), at(TUE, "10:00"));
    expect(actionsFor(working, true)).toMatchObject({ lunch: true, stepOut: true, done: true });
    expect(actionsFor(working, false).lunch).toBe(false);
    const away = compute(
      day(TUE, { segments: [seg(TUE, "09:00", "10:00")], absences: [absence(TUE, "10:00", null)] }),
      at(TUE, "10:05"),
    );
    expect(actionsFor(away, true)).toMatchObject({ primary: "back", lunch: false });
    const done = compute(
      day(TUE, { segments: [seg(TUE, "09:00", "17:00")] }, { closedAt: at(TUE, "17:00") }),
      at(TUE, "17:05"),
    );
    expect(actionsFor(done, true)).toMatchObject({ primary: null, quietBack: true });
  });

  it("checks deep-link actions against the state", () => {
    const fresh = compute(day(TUE), at(TUE, "08:00"));
    expect(deepLinkProblem("clock_in", fresh)).toBeNull();
    expect(deepLinkProblem("lunch", fresh)).toBe("You're not clocked in.");
    expect(deepLinkProblem("done", fresh)).toBe("You're not clocked in.");
    const working = compute(day(TUE, { segments: [seg(TUE, "09:00", null)] }), at(TUE, "10:00"));
    expect(deepLinkProblem("clock_in", working)).toBe("You're already clocked in.");
    expect(deepLinkProblem("step_out", working)).toBeNull();
    const away = compute(
      day(TUE, { segments: [seg(TUE, "09:00", "10:00")], absences: [absence(TUE, "10:00", null)] }),
      at(TUE, "10:05"),
    );
    expect(deepLinkProblem("step_out", away)).toBe("You're already away.");
    expect(punchForDeepLink("clock_in", away)).toBe("back");
    expect(punchForDeepLink("clock_in", fresh)).toBe("clock_in");
  });
});

describe("wall-clock input", () => {
  it("puts times before the rollover on the next calendar morning", () => {
    expect(instantOnWorkDate(TUE, "17:45", ZONE, 4)).toBe(at(TUE, "17:45"));
    expect(instantOnWorkDate(TUE, "01:30", ZONE, 4)).toBe(Date.parse("2026-12-02T01:30:00+01:00"));
  });

  it("offers started-earlier times after the last clock-out only", () => {
    const now = at(TUE, "09:40");
    const clock = (i: number) => formatClock(i, ZONE);
    const all = earlierOptions(now, at(TUE, "09:00"), null, clock);
    expect(all.map((o) => o.label)).toEqual([
      "At the scheduled start · 09:00",
      "15 minutes ago · 09:25",
      "30 minutes ago · 09:10",
    ]);
    const later = earlierOptions(now, at(TUE, "09:00"), at(TUE, "09:15"), clock);
    expect(later.map((o) => o.key)).toEqual(["m15"]);
    expect(earlierOptions(at(TUE, "08:50"), at(TUE, "09:00"), null, clock)).toHaveLength(2);
  });
});

describe("timeline", () => {
  const tags: TagDto[] = [
    {
      id: ERRAND_TAG,
      name: "Errand",
      color: "tag-2",
      icon: "bag-shopping",
      builtin: null,
      sortOrder: 1,
      archived: false,
    },
  ];
  const dto = (parts: Pick<WorkDayDto, "segments" | "absences">): WorkDayDto =>
    ({ date: TUE, timeZone: ZONE, ...parts }) as WorkDayDto;
  const segDto = (start: number, end: number | null) => ({
    id: `s${start}`,
    start,
    end,
    startZone: ZONE,
    endZone: null,
    source: "punch" as const,
    edited: false,
    originalStart: null,
    originalEnd: null,
    needsReview: false,
  });
  const absDto = (start: number, end: number | null, tagId: string | null, kind = "away") => ({
    id: `a${start}`,
    kind: kind as "away" | "lunch",
    start,
    end,
    tagId,
    note: null,
    allowanceId: null,
    source: "punch" as const,
    edited: false,
    originalStart: null,
    originalEnd: null,
  });

  it("runs from the first clock-in to now, with blocks by kind", () => {
    const now = at(TUE, "15:00");
    const data = timelineBlocks(
      dto({
        segments: [segDto(at(TUE, "09:00"), at(TUE, "12:00")), segDto(at(TUE, "12:30"), null)],
        absences: [
          absDto(at(TUE, "12:00"), at(TUE, "12:30"), null, "lunch"),
          absDto(at(TUE, "13:00"), at(TUE, "13:10"), ERRAND_TAG),
          absDto(at(TUE, "14:00"), at(TUE, "14:05"), null),
        ],
      }),
      now,
      tags,
    );
    expect(data?.from).toBe(at(TUE, "09:00"));
    expect(data?.to).toBe(now);
    expect(data?.blocks.map((b) => b.kind)).toEqual(["work", "lunch", "work", "away", "untagged"]);
    expect(data?.blocks[3]?.tag?.color).toBe("tag-2");
  });

  it("is empty before the first punch", () => {
    expect(timelineBlocks(dto({ segments: [], absences: [] }), at(TUE, "09:00"), tags)).toBeNull();
  });
});

describe("finishLineText", () => {
  it("keeps the week's even time after today hits zero", () => {
    expect(finishLineText(null, "18:00", "18:20")).toBe(
      "Full day by 18:00 · even for the week at 18:20",
    );
    expect(finishLineText("18:05", null, "18:25")).toBe(
      "Yours until 18:05 · even for the week at 18:25",
    );
    expect(finishLineText("18:05", null, null)).toBe("Yours until 18:05");
    expect(finishLineText(null, "18:00", null)).toBe("Full day by 18:00");
    expect(finishLineText(null, null, "18:20")).toBeNull();
  });
});

describe("deepLinkRunsAtOnce", () => {
  const origin = "https://sandglass.example";
  it("punches at once only when the installed app opens it with no cross-site referrer", () => {
    expect(deepLinkRunsAtOnce({ standalone: true, referrer: "", origin })).toBe(true);
    expect(deepLinkRunsAtOnce({ standalone: true, referrer: `${origin}/week`, origin })).toBe(true);
    expect(
      deepLinkRunsAtOnce({ standalone: true, referrer: "https://evil.example/", origin }),
    ).toBe(false);
    // A browser tab: any site can navigate there, so it asks first.
    expect(deepLinkRunsAtOnce({ standalone: false, referrer: "", origin })).toBe(false);
    expect(deepLinkRunsAtOnce({ standalone: true, referrer: "not a url", origin })).toBe(false);
    expect(deepLinkConfirmText("done")).toBe("Finish the day now?");
  });
});

describe("after-hours done", () => {
  const T = H(9); // a nine-hour target
  const END = at(TUE, "18:00");
  /** TUE is 20261201: variant 2 of three lines (1 of two); the next dates follow. */
  const msg = (shortMs: number, weekAfterMs: number | null = null, date = TUE) =>
    shortDayMessage({ date, shortMs, targetMs: T, weekAfterMs });

  it("is after hours from five minutes before the scheduled end on, only with time left on a working day", () => {
    expect(isAfterHours(END, END, T, 42 * M)).toBe(true);
    expect(isAfterHours(END + M, END, T, 42 * M)).toBe(true);
    expect(isAfterHours(END - 5 * M, END, T, 42 * M)).toBe(true);
    expect(isAfterHours(END - 5 * M - 1, END, T, 42 * M)).toBe(false);
    expect(isAfterHours(END, END, 0, 42 * M)).toBe(false);
    expect(isAfterHours(END, END, T, 0)).toBe(false);
  });

  it("is after hours with five minutes or less left in the glass, whatever the clock", () => {
    expect(isAfterHours(END - H(1), END, T, 5 * M)).toBe(true);
    expect(isAfterHours(END - H(1), END, T, 5 * M + 1)).toBe(false);
    expect(isAfterHours(END - H(1), END, 0, 5 * M)).toBe(false);
  });

  it("finds the end of a night shift that starts after midnight", () => {
    const night = Array.from({ length: 7 }, () => ({
      targetMinutes: 540,
      start: "02:00",
    })) as unknown as WeekSchedule;
    // 02:00 is before the 04:00 rollover, so TUE's shift runs 02:00-11:00 on WED.
    const end = scheduledEndAt(night, TUE, ZONE, 540, 4);
    expect(end).toBe(at("2026-12-02", "11:00"));
    expect(isAfterHours(at("2026-12-02", "10:54"), end, T, 30 * M)).toBe(false);
    expect(isAfterHours(at("2026-12-02", "10:55"), end, T, 30 * M)).toBe(true);
    expect(isAfterHours(at("2026-12-02", "11:00"), end, T, 30 * M)).toBe(true);
    expect(isAfterHours(at(TUE, "18:00"), end, T, 30 * M)).toBe(false);
  });

  it("scales the line to the share of the day left, edges inclusive", () => {
    // 5% of nine hours is 0:27, 15% is 1:21, 30% is 2:42.
    expect(msg(27 * M)).toBe("0:27 left. Almost the whole glass.");
    expect(msg(27 * M + 1)).toBe("0:27 left. Good work today.");
    expect(msg(81 * M)).toBe("1:21 left. Good work today.");
    expect(msg(81 * M + 1)).toBe("1:21 left. Pick it up tomorrow.");
    expect(msg(162 * M)).toBe("2:42 left. Pick it up tomorrow.");
    expect(msg(162 * M + 1)).toBe("2:42 left. Fresh start tomorrow.");
  });

  it("picks the variant by date, the same all day", () => {
    const dates = ["2026-12-01", "2026-12-02", "2026-12-03"];
    // The two closest tiers have two lines each, so they alternate.
    expect(dates.map((d) => msg(5 * M, null, d))).toEqual([
      "0:05 left. Almost the whole glass.",
      "0:05 left. Nice work.",
      "0:05 left. Almost the whole glass.",
    ]);
    expect(dates.map((d) => msg(H(1), null, d))).toEqual([
      "1:00 left. Good work today.",
      "1:00 left. Solid day.",
      "1:00 left. Good work today.",
    ]);
    expect(dates.map((d) => msg(H(2), null, d))).toEqual([
      "2:00 left. Pick it up tomorrow.",
      "2:00 left. Try again tomorrow.",
      "2:00 left. Tomorrow's a fresh glass.",
    ]);
    expect(dates.map((d) => msg(H(4), null, d))).toEqual([
      "4:00 left. Fresh start tomorrow.",
      "4:00 left. Better luck tomorrow.",
      "4:00 left. Some days run short.",
    ]);
    expect(msg(H(4), null, "2026-12-02")).toBe(msg(H(4), null, "2026-12-02"));
  });

  it("says the week is still even or ahead instead, when it is", () => {
    expect(msg(H(2), 0)).toBe("2:00 left. Still even for the week.");
    expect(msg(H(2), 20_000)).toBe("2:00 left. Still even for the week.");
    expect(msg(H(2), 20 * M)).toBe("2:00 left. Still 0:20 ahead for the week.");
    expect(msg(H(2), -M)).toBe("2:00 left. Pick it up tomorrow.");
    expect(msg(H(2), null)).toBe("2:00 left. Pick it up tomorrow.");
  });

  it("never says 0:00 left", () => {
    expect(msg(1)).toBe("0:01 left. Almost the whole glass.");
    expect(msg(29_999)).toBe("0:01 left. Almost the whole glass.");
    expect(msg(30_000)).toBe("0:01 left. Almost the whole glass.");
  });

  it("extends only the Done toast with the tail", () => {
    expect(punchToastText("done", "18:10", false, "0:42 left. Solid day.")).toBe(
      "Done for today at 18:10 · 0:42 left. Solid day.",
    );
    expect(punchToastText("done", "18:10", false)).toBe("Done for today at 18:10");
    expect(punchToastText("back", "18:10", false, "x")).toBe("Back to work at 18:10");
  });
});
