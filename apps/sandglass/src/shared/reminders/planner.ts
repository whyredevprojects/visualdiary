/**
 * The reminder planner (concept §3 "PWA, install and reminders"). Pure: the
 * every-minute cron and `refreshReminderState` feed it the user's settings
 * and today's computeDay result, and it answers two questions:
 *
 * - which reminders are due right now (each at most once per (kind, key));
 * - when the next one could possibly be due (`nextAt`), which the cron
 *   stores in reminder_state so a run with nothing to do is one indexed
 *   query.
 *
 * Reminders are derived from the current state each time, never queued, so
 * one that no longer applies (you came back from lunch, you clocked in) is
 * simply never produced. Quiet hours and "pause until" hold everything
 * back; overrides (holiday, PTO, sick) cancel "Forgot to clock in?".
 *
 * | Kind             | When                                                     | Key            |
 * | ---------------- | -------------------------------------------------------- | -------------- |
 * | clock_in         | scheduled start + 15 min, working day, no punch/override | date           |
 * | lunch_over       | the open lunch's allowance runs out                      | absence id     |
 * | still_out        | an absence open for 60 min                               | absence id     |
 * | day_complete     | the countdown reaches zero while working                 | date           |
 * | still_clocked_in | 60 min past zero, then once more at 21:00                | date:1, date:2 |
 * | timesheet_due    | 16:00 on the period's due date (end + due offset)        | period start   |
 */

import {
  addDays,
  type LocalDate,
  type LocalTime,
  localMinutes,
  zonedParts,
  zonedTimeToUtc,
} from "@workspace/dates";
import type { PushPayload } from "@workspace/push/shared";
import {
  type ClockFormat,
  type DayTotals,
  type DayWindow,
  expectedStartAt,
  formatClock,
  formatHoursMinutes,
  type Instant,
  MINUTE,
  msToMinutes,
  type PayPeriodConfig,
  payPeriodContaining,
  type ReminderKind,
  type WeekSchedule,
  type WorkDay,
  workDayWindow,
} from "../domain";
import { nowUrl } from "../now/actions";

/** "Forgot to clock in?" this long after the scheduled start. */
export const CLOCK_IN_GRACE_MS = 15 * MINUTE;
/** "Still out?" after an absence has been open this long. */
export const STILL_OUT_AFTER_MS = 60 * MINUTE;
/** "Still clocked in?" this long past zero. */
export const STILL_CLOCKED_IN_AFTER_MS = 60 * MINUTE;
/** The second "Still clocked in?" (local wall time on the work date). */
export const STILL_CLOCKED_IN_LATE: LocalTime = "21:00";
/** "Timesheet due" (local wall time on the period's due date). */
export const TIMESHEET_DUE_AT: LocalTime = "16:00";
/** "Day complete" is not worth sending once it is this stale. */
export const DAY_COMPLETE_STALE_MS = 60 * MINUTE;
/**
 * While a day is in progress the cron looks again at least this often, so
 * a punch whose writer forgot to call refreshReminderState still gets its
 * reminders, at most this late.
 */
export const ACTIVE_RECHECK_MS = 5 * MINUTE;

/** A notification button. `url` is opened (and may perform a punch, e.g. /now?do=done). */
export interface ReminderAction {
  action: string;
  title: string;
  /** Same-origin path; omitted: the button only dismisses. */
  url?: string;
}

/** "Back to work" on Lunch is over and Still out: opens /now?do=back. */
const BACK_TO_WORK: ReminderAction = {
  action: "back",
  title: "Back to work",
  url: nowUrl("back"),
};

/** What the service worker receives (PushPayload plus optional buttons). */
export interface ReminderPayload extends PushPayload {
  actions?: ReminderAction[];
}

export interface PlannedReminder {
  kind: ReminderKind;
  key: string;
  /** When it became (or becomes) due. */
  at: Instant;
  payload: ReminderPayload;
}

export interface ReminderPlanInput {
  now: Instant;
  enabled: Readonly<Record<ReminderKind, boolean>>;
  quietHours: { start: LocalTime; end: LocalTime };
  /** Reminders paused through this work date (inclusive). */
  pausedUntil: LocalDate | null;
  /** The user's zone (quiet hours are read in it). */
  timeZone: string;
  rolloverHour: number;
  schedule: WeekSchedule;
  payPeriod: PayPeriodConfig;
  clockFormat: ClockFormat;
  /** Today's work day (the one `now` falls in) and its computeDay result at `now`. */
  today: { day: WorkDay; totals: DayTotals; window: DayWindow };
  /** An earlier day still has a segment open (a forgotten clock-out or a night shift). */
  openElsewhere: boolean;
  /** Already sent: `${kind}:${key}`. */
  sent: ReadonlySet<string>;
}

export interface ReminderPlan {
  /** Due now, enabled, not sent yet, outside quiet hours and not paused. */
  due: PlannedReminder[];
  /** The next instant worth planning again; null when nothing could ever be due. */
  nextAt: Instant | null;
}

export const sentKey = (kind: ReminderKind, key: string): string => `${kind}:${key}`;

interface Candidate extends PlannedReminder {
  /** No longer worth sending from this instant on. */
  expiresAt: Instant | null;
}

/* ── Quiet hours ──────────────────────────────────────────────────────── */

const toMinutes = (t: LocalTime) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** True when `instant` is inside quiet hours [start, end) in `timeZone` (wrapping midnight). */
export function inQuietHours(
  instant: Instant,
  quiet: { start: LocalTime; end: LocalTime },
  timeZone: string,
): boolean {
  const s = toMinutes(quiet.start);
  const e = toMinutes(quiet.end);
  if (s === e) return false;
  const m = localMinutes(instant, timeZone);
  return s < e ? m >= s && m < e : m >= s || m < e;
}

/** The first instant after `instant` at which the wall clock shows `time`. */
export function nextWallTime(instant: Instant, time: LocalTime, timeZone: string): Instant {
  const date = zonedParts(instant, timeZone).date;
  for (let i = 0; i < 3; i++) {
    const at = zonedTimeToUtc(addDays(date, i), time, timeZone);
    if (at > instant) return at;
  }
  return zonedTimeToUtc(addDays(date, 3), time, timeZone);
}

/* ── Candidates ───────────────────────────────────────────────────────── */

function candidatesFor(input: ReminderPlanInput): Candidate[] {
  const { now, today, schedule, clockFormat, rolloverHour } = input;
  const { day, totals, window } = today;
  const zone = day.timeZone;
  const clock = (at: Instant) => formatClock(at, zone, clockFormat);
  const out: Candidate[] = [];

  /* Forgot to clock in? */
  if (
    totals.state === "not_started" &&
    totals.targetMs > 0 &&
    day.override === null &&
    !input.openElsewhere
  ) {
    const start = expectedStartAt(schedule, day.date, zone, rolloverHour);
    out.push({
      kind: "clock_in",
      key: day.date,
      at: start + CLOCK_IN_GRACE_MS,
      expiresAt: start + totals.targetMs,
      payload: {
        title: "Forgot to clock in?",
        body: `Your hours opened at ${clock(start)}. Clock in and they're yours, or tell Sandglass when you started.`,
        url: "/now",
        tag: "sg-clock-in",
        actions: [{ action: "clock_in", title: "Clock in now", url: "/now?do=clock_in" }],
      },
    });
  }

  /* Lunch is over / Still out? */
  const away = totals.openAbsence;
  if (away && (totals.state === "lunch" || totals.state === "away")) {
    if (away.kind === "lunch" && away.allowanceEndsAt !== null) {
      out.push({
        kind: "lunch_over",
        key: away.id,
        at: away.allowanceEndsAt,
        expiresAt: null,
        payload: {
          title: "Lunch is over",
          body: `Your ${formatHoursMinutes(msToMinutes(away.allowanceMs))} lunch ran out at ${clock(away.allowanceEndsAt)}. Time away from now on isn't counted.`,
          url: "/now",
          tag: "sg-away",
          actions: [BACK_TO_WORK],
        },
      });
    }
    out.push({
      kind: "still_out",
      key: away.id,
      at: away.start + STILL_OUT_AFTER_MS,
      expiresAt: null,
      payload: {
        title: "Still out?",
        body: `You stepped out at ${clock(away.start)}. Open Sandglass when you're back, or to tag the time.`,
        url: "/now",
        tag: "sg-away",
        actions: [BACK_TO_WORK],
      },
    });
  }

  /* Day complete / Still clocked in? */
  if (totals.targetMs > 0 && (totals.state === "working" || totals.state === "lunch")) {
    let zero: Instant | null = null;
    if (totals.remainingMs === 0) zero = totals.zeroAt ?? now;
    else if (totals.state === "working") zero = now + totals.remainingMs;
    else if (away?.allowanceEndsAt != null && now + totals.remainingMs <= away.allowanceEndsAt) {
      zero = now + totals.remainingMs;
    }
    if (zero !== null && !totals.needsReview) {
      out.push({
        kind: "day_complete",
        key: day.date,
        at: zero,
        expiresAt: zero + DAY_COMPLETE_STALE_MS,
        payload: {
          title: "Day well spent",
          body: `You used all ${formatHoursMinutes(msToMinutes(totals.targetMs))}. Anything more is extra for the week.`,
          url: "/now",
          tag: "sg-day",
          actions: [{ action: "done", title: "Done for today", url: "/now?do=done" }],
        },
      });
    }
  }

  if (totals.state === "working") {
    const late = zonedTimeToUtc(day.date, STILL_CLOCKED_IN_LATE, zone);
    const lateOk = late > window.start && late < window.end;
    const stillWorkingActions: ReminderAction[] = [
      { action: "done", title: "Clock out now", url: "/now?do=done" },
      { action: "dismiss", title: "Still working" },
    ];
    let first: Instant | null = null;
    if (totals.targetMs > 0) {
      const zero = totals.remainingMs === 0 ? (totals.zeroAt ?? now) : now + totals.remainingMs;
      first = zero + STILL_CLOCKED_IN_AFTER_MS;
      out.push({
        kind: "still_clocked_in",
        key: `${day.date}:1`,
        at: first,
        expiresAt: lateOk && late > first ? late : window.end,
        payload: {
          title: "Still clocked in?",
          body: `You'd used your full day by ${clock(zero)} and the clock is still running. If you've left, clock out and set the time.`,
          url: "/now",
          tag: "sg-day",
          actions: stillWorkingActions,
        },
      });
    }
    if (lateOk && (first === null || late > first)) {
      out.push({
        kind: "still_clocked_in",
        key: `${day.date}:2`,
        at: late,
        expiresAt: window.end,
        payload: {
          title: "Still clocked in?",
          body: "It's late and Sandglass still has you working. If you've left, clock out and set the time.",
          url: "/now",
          tag: "sg-day",
          actions: stillWorkingActions,
        },
      });
    }
  }

  /* Timesheet due: on the date the user set, whatever the schedule says about that day */
  const period = payPeriodContaining(
    addDays(day.date, -input.payPeriod.paydayOffsetDays),
    input.payPeriod,
  );
  if (period.payday === day.date) {
    out.push({
      kind: "timesheet_due",
      key: period.start,
      at: zonedTimeToUtc(day.date, TIMESHEET_DUE_AT, zone),
      expiresAt: window.end,
      payload: {
        title: "Timesheet due",
        body: "Your timesheet is due today. Your hours are ready to copy.",
        url: `/timesheet/${period.start}`,
        tag: "sg-timesheet",
      },
    });
  }

  return out;
}

/* ── The plan ─────────────────────────────────────────────────────────── */

export function planReminders(input: ReminderPlanInput): ReminderPlan {
  const { now, today } = input;
  const date = today.day.date;

  // Paused through a date (inclusive): nothing until the day after it begins.
  if (input.pausedUntil !== null && date <= input.pausedUntil) {
    return {
      due: [],
      nextAt: workDayWindow(addDays(input.pausedUntil, 1), input.timeZone, input.rolloverHour)
        .start,
    };
  }

  const pending = candidatesFor(input).filter(
    (c) => input.enabled[c.kind] && !input.sent.has(sentKey(c.kind, c.key)),
  );
  const live = pending.filter((c) => c.expiresAt === null || c.expiresAt > now);
  const dueNow = live.filter((c) => c.at <= now);
  const future = live.filter((c) => c.at > now).map((c) => c.at);

  const quiet = inQuietHours(now, input.quietHours, input.timeZone);
  const quietEnd = quiet ? nextWallTime(now, input.quietHours.end, input.timeZone) : null;

  // Always look again when the day rolls over (tomorrow's reminders).
  const wakeups = [...future, today.window.end];
  if (quietEnd !== null && dueNow.length > 0) wakeups.push(quietEnd);
  const inProgress =
    today.totals.state === "working" ||
    today.totals.state === "lunch" ||
    today.totals.state === "away";
  if (inProgress) wakeups.push(now + ACTIVE_RECHECK_MS);

  let nextAt = Math.min(...wakeups);
  // Nothing goes out in quiet hours: a wakeup inside them waits for their end.
  if (inQuietHours(nextAt, input.quietHours, input.timeZone)) {
    nextAt = nextWallTime(nextAt, input.quietHours.end, input.timeZone);
  }

  const due = quiet ? [] : dueNow.map(({ kind, key, at, payload }) => ({ kind, key, at, payload }));
  return { due, nextAt };
}
