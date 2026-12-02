import { describe, expect, it } from "vitest";
import { DEFAULT_NUDGES, DEFAULT_ROUTINE, type Routine } from "../../src/shared/domain";
import {
  inQuietHours,
  type NudgeLogEntry,
  type NudgeSettings,
  type NudgeState,
  planNudges,
  silentWorkingDays,
  weeklyNudgeDate,
} from "../../src/worker/nudges/plan";

const t = (iso: string) => Date.parse(iso);

// Europe/London is on GMT (= UTC) from late October to late March.
function settings(overrides: Partial<NudgeSettings> = {}): NudgeSettings {
  return {
    timeZone: "Europe/London",
    workingDays: [1, 2, 3, 4, 5],
    nudges: structuredClone(DEFAULT_NUDGES),
    routine: { ...DEFAULT_ROUTINE },
    followUpEnabled: true,
    quietHours: { start: "20:00", end: "07:00" },
    pausedUntil: null,
    autoPaused: false,
    lastActiveAt: null,
    quietResetAt: null,
    createdAt: t("2026-11-01T09:00:00Z"),
    ...overrides,
  };
}

function state(overrides: Partial<NudgeState> = {}): NudgeState {
  return {
    entryKeys: new Set(),
    lastEntryDate: "2026-11-27",
    reviewKeys: new Set(),
    skipped: {},
    log: [],
    ...overrides,
  };
}

const log = (kind: NudgeLogEntry["kind"], targetKey: string, sentAt: string): NudgeLogEntry => ({
  kind,
  targetKey,
  sentAt: t(sentAt),
});

const kinds = (now: string, s = settings(), st = state(), subs = 1) =>
  planNudges(t(now), s, st, subs).map((n) => `${n.kind}:${n.targetKey}`);

// Monday 30 Nov 2026.
const MONDAY = "2026-11-30";

describe("planNudges: daily nudges", () => {
  it("sends the morning nudge at its time on a working day", () => {
    const [n, ...rest] = planNudges(t(`${MONDAY}T08:30:00Z`), settings(), state(), 1);
    expect(rest).toEqual([]);
    expect(n).toMatchObject({
      kind: "morning",
      targetKey: MONDAY,
      alsoLog: [],
      pauseAfter: false,
      payload: { title: "Good morning", url: "/write/morning", tag: "tidemark-morning" },
    });
  });

  it("uses the full-form copy naming the last working day when its evening is missing", () => {
    const [n] = planNudges(t(`${MONDAY}T08:30:00Z`), settings(), state(), 1);
    expect(n?.payload.body).toBe("A quick look back at Friday, then one thing for today.");
    const [tue] = planNudges(t("2026-12-01T08:30:00Z"), settings(), state(), 1);
    expect(tue?.payload.body).toBe("A quick look back at yesterday, then one thing for today.");
  });

  it("uses the short-form copy when last working day's evening exists", () => {
    const st = state({ entryKeys: new Set(["2026-11-27:evening"]) });
    const [n] = planNudges(t(`${MONDAY}T08:30:00Z`), settings(), st, 1);
    expect(n?.payload.body).toBe("A minute to set today's intention.");
  });

  it("sends the evening nudge with its copy and URL", () => {
    const [n] = planNudges(t(`${MONDAY}T17:30:00Z`), settings(), state(), 1);
    expect(n).toMatchObject({
      kind: "evening",
      targetKey: MONDAY,
      payload: {
        title: "Winding down",
        body: "How did today go? Three short questions.",
        url: "/write/evening",
      },
    });
  });

  it("is due for 15 minutes after its slot, and not before", () => {
    expect(kinds(`${MONDAY}T08:29:59Z`)).toEqual([]);
    expect(kinds(`${MONDAY}T08:30:00Z`)).toEqual([`morning:${MONDAY}`]);
    expect(kinds(`${MONDAY}T08:44:59Z`)).toEqual([`morning:${MONDAY}`]);
    expect(kinds(`${MONDAY}T08:45:00Z`)).toEqual([]);
  });

  it("is not sent twice", () => {
    const st = state({ log: [log("morning", MONDAY, `${MONDAY}T08:30:00Z`)] });
    expect(kinds(`${MONDAY}T08:35:00Z`, settings(), st)).toEqual([]);
  });

  it("skips non-working days", () => {
    expect(kinds("2026-11-29T08:30:00Z")).toEqual([]); // Sunday
    const sundays = settings({ workingDays: [7] });
    expect(kinds("2026-11-29T08:30:00Z", sundays)).toEqual(["morning:2026-11-29"]);
  });

  it("skips when that entry exists, as draft or done", () => {
    const st = state({ entryKeys: new Set([`${MONDAY}:morning`]) });
    expect(kinds(`${MONDAY}T08:30:00Z`, settings(), st)).toEqual([]);
    // The evening is independent of the morning.
    expect(kinds(`${MONDAY}T17:30:00Z`, settings(), st)).toEqual([`evening:${MONDAY}`]);
  });

  it("respects per-nudge switches and times", () => {
    const s = settings();
    s.nudges.morning = { enabled: false, time: "08:30" };
    s.nudges.evening = { enabled: true, time: "18:15" };
    expect(kinds(`${MONDAY}T08:30:00Z`, s)).toEqual([]);
    expect(kinds(`${MONDAY}T17:30:00Z`, s)).toEqual([]);
    expect(kinds(`${MONDAY}T18:15:00Z`, s)).toEqual([`evening:${MONDAY}`]);
  });

  it("sends nothing without a subscribed device, while auto-paused, or while paused", () => {
    expect(kinds(`${MONDAY}T08:30:00Z`, settings(), state(), 0)).toEqual([]);
    expect(kinds(`${MONDAY}T08:30:00Z`, settings({ autoPaused: true }))).toEqual([]);
    expect(kinds(`${MONDAY}T08:30:00Z`, settings({ pausedUntil: MONDAY }))).toEqual([]);
    expect(kinds(`${MONDAY}T08:30:00Z`, settings({ pausedUntil: "2026-12-04" }))).toEqual([]);
    expect(kinds(`${MONDAY}T08:30:00Z`, settings({ pausedUntil: "2026-11-29" }))).toEqual([
      `morning:${MONDAY}`,
    ]);
  });

  it("follows the user's time zone, across DST", () => {
    const ny = settings({ timeZone: "America/New_York" });
    expect(kinds(`${MONDAY}T13:30:00Z`, ny)).toEqual([`morning:${MONDAY}`]); // 08:30 EST
    // London on Monday 30 March 2026 (BST): 08:30 local is 07:30Z.
    expect(kinds("2026-03-30T07:30:00Z")).toEqual(["morning:2026-03-30"]);
    expect(kinds("2026-03-30T08:30:00Z")).toEqual([]);
  });

  it("attributes a slot before 04:00 to the previous journal day", () => {
    const s = settings({ quietHours: { start: "00:00", end: "00:00" } });
    s.nudges.evening = { enabled: true, time: "01:00" };
    // 01:00 on Tuesday belongs to Monday's evening.
    expect(kinds("2026-12-01T01:00:00Z", s)).toEqual([`evening:${MONDAY}`]);
    // 01:00 on Saturday belongs to Friday, a working day.
    expect(kinds("2026-12-05T01:00:00Z", s)).toEqual(["evening:2026-12-04"]);
  });
});

describe("planNudges: follow-ups", () => {
  const sentMorning = state({ log: [log("morning", MONDAY, `${MONDAY}T08:30:00Z`)] });

  it("sends one follow-up 60 minutes after a sent nudge", () => {
    const [n] = planNudges(t(`${MONDAY}T09:30:00Z`), settings(), sentMorning, 1);
    expect(n).toMatchObject({
      kind: "follow_up",
      targetKey: `morning:${MONDAY}`,
      payload: {
        title: "Still here if you'd like",
        body: "Your morning reflection is open. No rush.",
        url: "/write/morning",
      },
    });
    expect(kinds(`${MONDAY}T09:29:00Z`, settings(), sentMorning)).toEqual([]);
  });

  it("is capped at one", () => {
    const st = state({
      log: [...sentMorning.log, log("follow_up", `morning:${MONDAY}`, `${MONDAY}T09:30:00Z`)],
    });
    expect(kinds(`${MONDAY}T09:35:00Z`, settings(), st)).toEqual([]);
  });

  it("needs the original nudge to have been sent", () => {
    expect(kinds(`${MONDAY}T09:30:00Z`)).toEqual([]);
  });

  it("is skipped once the entry exists, or when follow-ups are off", () => {
    const written = state({ ...sentMorning, entryKeys: new Set([`${MONDAY}:morning`]) });
    expect(kinds(`${MONDAY}T09:30:00Z`, settings(), written)).toEqual([]);
    expect(kinds(`${MONDAY}T09:30:00Z`, settings({ followUpEnabled: false }), sentMorning)).toEqual(
      [],
    );
  });

  it("is dropped, not delayed, when it would land in quiet hours", () => {
    const s = settings();
    s.nudges.evening = { enabled: true, time: "19:30" };
    const st = state({ log: [log("evening", MONDAY, `${MONDAY}T19:30:00Z`)] });
    expect(kinds(`${MONDAY}T20:30:00Z`, s, st)).toEqual([]);
    expect(kinds(`${MONDAY}T20:40:00Z`, s, st)).toEqual([]);
    expect(kinds("2026-12-01T07:00:00Z", s, st)).toEqual([]);
  });

  it("is never sent for reviews", () => {
    const st = state({ log: [log("weekly", "2026-W49", "2026-12-04T16:00:00Z")] });
    expect(kinds("2026-12-04T17:00:00Z", settings(), st)).toEqual([]);
  });
});

describe("planNudges: quiet hours", () => {
  it("drops a nudge whose slot is inside quiet hours", () => {
    const s = settings();
    s.nudges.evening = { enabled: true, time: "21:00" };
    s.nudges.morning = { enabled: true, time: "06:45" };
    expect(kinds(`${MONDAY}T21:00:00Z`, s)).toEqual([]);
    expect(kinds(`${MONDAY}T06:45:00Z`, s)).toEqual([]);
  });

  it("handles windows that do and don't wrap midnight", () => {
    const wrap = { start: "20:00", end: "07:00" };
    expect(inQuietHours(20 * 60, wrap)).toBe(true);
    expect(inQuietHours(6 * 60 + 59, wrap)).toBe(true);
    expect(inQuietHours(7 * 60, wrap)).toBe(false);
    expect(inQuietHours(19 * 60 + 59, wrap)).toBe(false);
    const day = { start: "12:00", end: "14:00" };
    expect(inQuietHours(12 * 60, day)).toBe(true);
    expect(inQuietHours(14 * 60, day)).toBe(false);
    expect(inQuietHours(3 * 60, { start: "00:00", end: "00:00" })).toBe(false);
  });
});

describe("planNudges: reviews", () => {
  const FRIDAY = "2026-12-04"; // week 2026-W49

  it("sends the weekly nudge on Friday at 16:00 with its copy", () => {
    const [n] = planNudges(t(`${FRIDAY}T16:00:00Z`), settings(), state(), 1);
    expect(n).toMatchObject({
      kind: "weekly",
      targetKey: "2026-W49",
      payload: {
        title: "The week, looking back",
        body: "Your week is ready to review whenever you are.",
        url: "/review/week/2026-W49",
      },
    });
  });

  it("skips the weekly nudge when the review exists, or before the window opens", () => {
    const st = state({ reviewKeys: new Set(["week:2026-W49"]) });
    expect(kinds(`${FRIDAY}T16:00:00Z`, settings(), st)).toEqual([]);
    const early = settings();
    early.nudges.weekly = { enabled: true, time: "11:00" };
    expect(kinds(`${FRIDAY}T11:00:00Z`, early)).toEqual([]);
  });

  it("skips the weekly nudge for a skipped week, but not for the next one", () => {
    const st = state({ skipped: { week: "2026-W49" } });
    expect(kinds(`${FRIDAY}T16:00:00Z`, settings(), st)).toEqual([]);
    // The next week's nudge goes out as normal (Friday 11 Dec).
    expect(kinds("2026-12-11T16:00:00Z", settings(), st)).toEqual(["weekly:2026-W50"]);
    // An older skip doesn't cover a newer week.
    const older = state({ skipped: { week: "2026-W48" } });
    expect(kinds(`${FRIDAY}T16:00:00Z`, settings(), older)).toEqual(["weekly:2026-W49"]);
  });

  it("sends a review nudge set before noon when the window opens at 12:00", () => {
    const early = settings();
    early.nudges.weekly = { enabled: true, time: "09:00" };
    expect(kinds(`${FRIDAY}T09:00:00Z`, early)).toEqual([]);
    expect(kinds(`${FRIDAY}T11:59:00Z`, early)).toEqual([]);
    expect(kinds(`${FRIDAY}T12:00:00Z`, early)).toEqual(["weekly:2026-W49"]);
    expect(kinds(`${FRIDAY}T12:10:00Z`, early)).toEqual(["weekly:2026-W49"]);
    expect(kinds(`${FRIDAY}T12:20:00Z`, early)).toEqual([]);
    // Monthly: 31 Dec 2026 (Thursday) is December's last working day.
    const monthly = settings();
    monthly.nudges.monthly = { enabled: true, time: "08:00" };
    expect(kinds("2026-12-31T08:00:00Z", monthly)).toEqual([]);
    expect(kinds("2026-12-31T12:05:00Z", monthly)).toEqual(["monthly:2026-12"]);
    // An afternoon time is unchanged.
    expect(kinds(`${FRIDAY}T12:00:00Z`)).toEqual([]);
  });

  it("uses the week's last working day from Friday on, else Friday", () => {
    expect(weeklyNudgeDate("2026-W49", [1, 2, 3, 4, 5])).toBe(FRIDAY);
    expect(weeklyNudgeDate("2026-W49", [1, 2, 3])).toBe(FRIDAY);
    expect(weeklyNudgeDate("2026-W49", [1, 2, 3, 4, 5, 6])).toBe("2026-12-05");
    expect(kinds(`${FRIDAY}T16:00:00Z`, settings({ workingDays: [1, 2, 3] }))).toEqual([
      "weekly:2026-W49",
    ]);
  });

  it("sends the evening nudge as normal on review days", () => {
    const s = settings();
    s.nudges.weekly = { enabled: true, time: "17:30" };
    expect(kinds(`${FRIDAY}T17:30:00Z`, s).sort()).toEqual([
      `evening:${FRIDAY}`,
      "weekly:2026-W49",
    ]);
  });

  it("sends the monthly nudge on the month's last working day", () => {
    // 31 Dec 2026 is a Thursday.
    const [n] = planNudges(t("2026-12-31T16:00:00Z"), settings(), state(), 1);
    expect(n).toMatchObject({
      kind: "monthly",
      targetKey: "2026-12",
      payload: {
        title: "December, looking back",
        body: "A wider look at the month, when you have ten minutes.",
        url: "/review/month/2026-12",
      },
    });
  });

  it("sends only the monthly when both fall on the same day", () => {
    // Friday 30 Oct 2026 is the last working day of October and of week 44.
    expect(kinds("2026-10-30T16:00:00Z")).toEqual(["monthly:2026-10"]);
    // …unless the monthly review is already started.
    const st = state({ reviewKeys: new Set(["month:2026-10"]) });
    expect(kinds("2026-10-30T16:00:00Z", settings(), st)).toEqual(["weekly:2026-W44"]);
    // …or skipped.
    const skipped = state({ skipped: { month: "2026-10" } });
    expect(kinds("2026-10-30T16:00:00Z", settings(), skipped)).toEqual(["weekly:2026-W44"]);
  });

  it("sends no weekly on the shared day once the monthly went out, even if then skipped", () => {
    // Fri 30 Oct 2026: October's and week 44's nudge day. Weekly set later than monthly.
    const s = settings();
    s.nudges.weekly = { enabled: true, time: "17:00" };
    const sent = log("monthly", "2026-10", "2026-10-30T16:00:00Z");
    const skippedAfter = state({ log: [sent], skipped: { month: "2026-10" } });
    expect(kinds("2026-10-30T17:00:00Z", s, skippedAfter)).toEqual([]);
    const writtenAfter = state({ log: [sent], reviewKeys: new Set(["month:2026-10"]) });
    expect(kinds("2026-10-30T17:00:00Z", s, writtenAfter)).toEqual([]);
    // Skipped before the monthly went out: the weekly takes its place.
    expect(kinds("2026-10-30T17:00:00Z", s, state({ skipped: { month: "2026-10" } }))).toEqual([
      "weekly:2026-W44",
    ]);
  });

  it("skips the monthly nudge for a skipped month", () => {
    const st = state({ skipped: { month: "2026-12" } });
    expect(kinds("2026-12-31T16:00:00Z", settings(), st)).toEqual([]);
    // A skipped week doesn't touch the month.
    const week = state({ skipped: { week: "2026-W53" } });
    expect(kinds("2026-12-31T16:00:00Z", settings(), week)).toEqual(["monthly:2026-12"]);
  });

  it("folds one repeat of a missed review into the next working morning", () => {
    const st = state({ log: [log("weekly", "2026-W48", "2026-11-27T16:00:00Z")] });
    const [n, ...rest] = planNudges(t(`${MONDAY}T08:30:00Z`), settings(), st, 1);
    expect(rest).toEqual([]);
    expect(n?.kind).toBe("morning");
    expect(n?.payload.body).toBe(
      "A quick look back at Friday, then one thing for today. Your week is still there to review, too.",
    );
    expect(n?.alsoLog).toEqual([{ kind: "review_repeat", targetKey: "week:2026-W48" }]);
  });

  it("repeats only once, only on the next working day, and only while unanswered", () => {
    const sent = log("weekly", "2026-W48", "2026-11-27T16:00:00Z");
    const repeated = state({
      log: [sent, log("review_repeat", "week:2026-W48", `${MONDAY}T08:30Z`)],
    });
    expect(planNudges(t(`${MONDAY}T08:30:00Z`), settings(), repeated, 1)[0]?.alsoLog).toEqual([]);
    const tuesday = planNudges(t("2026-12-01T08:30:00Z"), settings(), state({ log: [sent] }), 1);
    expect(tuesday[0]?.alsoLog).toEqual([]);
    const answered = state({ log: [sent], reviewKeys: new Set(["week:2026-W48"]) });
    expect(planNudges(t(`${MONDAY}T08:30:00Z`), settings(), answered, 1)[0]?.alsoLog).toEqual([]);
    // Skipped after the nudge: no repeat, and the morning reads as usual.
    const skipped = state({ log: [sent], skipped: { week: "2026-W48" } });
    const [n] = planNudges(t(`${MONDAY}T08:30:00Z`), settings(), skipped, 1);
    expect(n?.alsoLog).toEqual([]);
    expect(n?.payload.body).not.toContain("still there to review");
  });

  it("names the month when a monthly review is the one missed", () => {
    // October's nudge went on Fri 30 Oct; next working day is Mon 2 Nov.
    const st = state({
      log: [log("monthly", "2026-10", "2026-10-30T16:00:00Z")],
      lastEntryDate: "2026-10-30",
    });
    const [n] = planNudges(
      t("2026-11-02T08:30:00Z"),
      settings({ createdAt: t("2026-10-01T00:00Z") }),
      st,
      1,
    );
    expect(n?.payload.body).toContain("Your month is still there to review, too.");
    expect(n?.alsoLog).toEqual([{ kind: "review_repeat", targetKey: "month:2026-10" }]);
  });
});

describe("planNudges: going quiet", () => {
  // Two full working weeks back from Monday 30 Nov.
  const silentSince = (date: string) => state({ lastEntryDate: date });

  it("counts consecutive silent working days before today", () => {
    expect(silentWorkingDays(MONDAY, settings(), silentSince("2026-11-27"))).toBe(0);
    expect(silentWorkingDays(MONDAY, settings(), silentSince("2026-11-26"))).toBe(1);
    expect(silentWorkingDays(MONDAY, settings(), silentSince("2026-11-20"))).toBe(5);
    expect(silentWorkingDays(MONDAY, settings(), silentSince("2026-11-13"))).toBe(10);
    // Sign-up counts as a start too.
    const fresh = settings({ createdAt: t("2026-11-26T10:00:00Z") });
    expect(silentWorkingDays(MONDAY, fresh, silentSince("2020-01-01"))).toBe(1);
  });

  it("stops follow-ups after 5 silent working days, but keeps the nudge", () => {
    const st = state({
      lastEntryDate: "2026-11-20",
      log: [log("morning", MONDAY, `${MONDAY}T08:30:00Z`)],
    });
    expect(kinds(`${MONDAY}T09:30:00Z`, settings(), st)).toEqual([]);
    expect(kinds(`${MONDAY}T08:30:00Z`, settings(), silentSince("2026-11-20"))).toEqual([
      `morning:${MONDAY}`,
    ]);
    // Four silent days: follow-ups still on.
    const four = state({ lastEntryDate: "2026-11-23", log: st.log });
    expect(kinds(`${MONDAY}T09:30:00Z`, settings(), four)).toEqual([`follow_up:morning:${MONDAY}`]);
  });

  it("sends one 'going quiet' message after 10, then pauses", () => {
    const planned = planNudges(t(`${MONDAY}T08:30:00Z`), settings(), silentSince("2026-11-13"), 1);
    expect(planned).toHaveLength(1);
    expect(planned[0]).toMatchObject({
      kind: "going_quiet",
      pauseAfter: true,
      payload: {
        title: "We'll go quiet for now",
        body: "Nudges are paused. They start again whenever you come back.",
        url: "/today",
      },
    });
  });

  it("starts counting afresh when the app is opened after going quiet", () => {
    const st = state({
      lastEntryDate: "2026-10-01",
      log: [log("going_quiet", "x", "2026-11-16T08:30:00Z")],
    });
    // Opened the app on Friday 27th: silence counts from there.
    const s = settings({
      createdAt: t("2026-09-01T00:00Z"),
      lastActiveAt: t("2026-11-27T12:00:00Z"),
    });
    expect(silentWorkingDays(MONDAY, s, st)).toBe(0);
    expect(kinds(`${MONDAY}T08:30:00Z`, s, st)).toEqual([`morning:${MONDAY}`]);
    // Opening the app before the going-quiet message doesn't reset the count.
    const before = settings({
      createdAt: t("2026-09-01T00:00Z"),
      lastActiveAt: t("2026-11-10T12:00Z"),
    });
    expect(silentWorkingDays(MONDAY, before, st)).toBeGreaterThanOrEqual(10);
  });

  it("doesn't go quiet again for a returning user whose going-quiet message is out of the log", () => {
    // Went quiet on 6 Nov (older than the 16-day log lookback, so not in
    // `log`); opened the app on Friday 27th, which lifted the pause.
    const st = state({ lastEntryDate: "2026-10-20", log: [] });
    const s = settings({
      createdAt: t("2026-09-01T00:00Z"),
      lastActiveAt: t("2026-11-27T12:00:00Z"),
      quietResetAt: t("2026-11-27T12:00:00Z"),
    });
    expect(silentWorkingDays(MONDAY, s, st)).toBe(0);
    expect(kinds(`${MONDAY}T08:30:00Z`, s, st)).toEqual([`morning:${MONDAY}`]);
    // Without the reset it would be "going quiet" again, every time.
    const noReset = settings({ ...s, quietResetAt: null });
    expect(kinds(`${MONDAY}T08:30:00Z`, noReset, st)).toEqual([`going_quiet:2026-10-20:${MONDAY}`]);
    // Two silent weeks after the reset, it goes quiet again as normal.
    expect(kinds("2026-12-14T08:30:00Z", s, st)).toEqual(["going_quiet:2026-10-20:2026-12-14"]);
  });

  it("doesn't open with 'We'll go quiet' for an old account that only now turns on push", () => {
    // Signed up in October, never wrote, subscribed a device on Sunday 29th.
    const st = state({ lastEntryDate: null });
    const s = settings({
      createdAt: t("2026-10-01T09:00:00Z"),
      quietResetAt: t("2026-11-29T20:00:00Z"),
    });
    expect(kinds(`${MONDAY}T08:30:00Z`, s, st)).toEqual([`morning:${MONDAY}`]);
    expect(kinds(`${MONDAY}T08:30:00Z`, settings({ ...s, quietResetAt: null }), st)).toEqual([
      `going_quiet:never:${MONDAY}`,
    ]);
  });
});

describe("planNudges: optional reflection points", () => {
  const FRIDAY = "2026-12-04"; // week 2026-W49
  const optional = (...points: (keyof Routine)[]) => {
    const routine = { ...DEFAULT_ROUTINE };
    for (const p of points) routine[p] = false;
    return settings({ routine });
  };

  it("sends no morning or evening nudge for an optional point, even with its nudge on", () => {
    const s = optional("morning", "evening");
    expect(s.nudges.morning.enabled).toBe(true);
    expect(s.nudges.evening.enabled).toBe(true);
    expect(kinds(`${MONDAY}T08:30:00Z`, s)).toEqual([]);
    expect(kinds(`${MONDAY}T17:30:00Z`, s)).toEqual([]);
    // The other point is unaffected.
    expect(kinds(`${MONDAY}T08:30:00Z`, optional("evening"))).toEqual([`morning:${MONDAY}`]);
    expect(kinds(`${MONDAY}T17:30:00Z`, optional("morning"))).toEqual([`evening:${MONDAY}`]);
  });

  it("sends no follow-up when the point became optional after its nudge went out", () => {
    const st = state({ log: [log("morning", MONDAY, `${MONDAY}T08:30:00Z`)] });
    expect(kinds(`${MONDAY}T09:30:00Z`, settings(), st)).toEqual([`follow_up:morning:${MONDAY}`]);
    expect(kinds(`${MONDAY}T09:30:00Z`, optional("morning"), st)).toEqual([]);
    const ev = state({ log: [log("evening", MONDAY, `${MONDAY}T17:30:00Z`)] });
    expect(kinds(`${MONDAY}T18:30:00Z`, optional("evening"), ev)).toEqual([]);
  });

  it("sends no weekly nudge for an optional weekly review", () => {
    expect(kinds(`${FRIDAY}T16:00:00Z`, optional("weekly"))).toEqual([]);
    expect(kinds(`${FRIDAY}T16:00:00Z`, optional("monthly"))).toEqual(["weekly:2026-W49"]);
  });

  it("sends no monthly nudge for an optional monthly review", () => {
    expect(kinds("2026-12-31T16:00:00Z", optional("monthly"))).toEqual([]);
    expect(kinds("2026-12-31T16:00:00Z", optional("weekly"))).toEqual(["monthly:2026-12"]);
  });

  it("still sends the weekly on the shared day when the monthly is optional", () => {
    // Fri 30 Oct 2026: October's and week 44's nudge day.
    expect(kinds("2026-10-30T16:00:00Z", optional("monthly"))).toEqual(["weekly:2026-W44"]);
    // Both optional: nothing.
    expect(kinds("2026-10-30T16:00:00Z", optional("monthly", "weekly"))).toEqual([]);
  });

  it("folds in no repeat for a review made optional after its nudge went out", () => {
    const week = state({ log: [log("weekly", "2026-W48", "2026-11-27T16:00:00Z")] });
    const [n] = planNudges(t(`${MONDAY}T08:30:00Z`), optional("weekly"), week, 1);
    expect(n?.kind).toBe("morning");
    expect(n?.alsoLog).toEqual([]);
    expect(n?.payload.body).not.toContain("still there to review");

    const month = state({
      log: [log("monthly", "2026-10", "2026-10-30T16:00:00Z")],
      lastEntryDate: "2026-10-30",
    });
    const s = optional("monthly");
    s.createdAt = t("2026-10-01T00:00Z");
    const [m] = planNudges(t("2026-11-02T08:30:00Z"), s, month, 1);
    expect(m?.alsoLog).toEqual([]);
    expect(m?.payload.body).not.toContain("still there to review");
  });

  it("sends no review repeat at all while the morning is optional (documented limitation)", () => {
    const st = state({ log: [log("weekly", "2026-W48", "2026-11-27T16:00:00Z")] });
    expect(kinds(`${MONDAY}T08:30:00Z`, optional("morning"), st)).toEqual([]);
  });

  it("doesn't change the silent working-day count", () => {
    const st = state({ lastEntryDate: "2026-11-20" });
    const all = optional("morning", "evening", "weekly", "monthly");
    expect(silentWorkingDays(MONDAY, all, st)).toBe(silentWorkingDays(MONDAY, settings(), st));
    expect(silentWorkingDays(MONDAY, optional("evening"), st)).toBe(5);
  });

  it("goes quiet through the routine point's nudge, and never with both daily optional", () => {
    const st = state({ lastEntryDate: "2026-11-13" });
    expect(kinds(`${MONDAY}T08:30:00Z`, optional("morning"), st)).toEqual([]);
    expect(kinds(`${MONDAY}T17:30:00Z`, optional("morning"), st)).toEqual([
      `going_quiet:2026-11-13:${MONDAY}`,
    ]);
    const both = optional("morning", "evening");
    expect(kinds(`${MONDAY}T08:30:00Z`, both, st)).toEqual([]);
    expect(kinds(`${MONDAY}T17:30:00Z`, both, st)).toEqual([]);
  });
});
