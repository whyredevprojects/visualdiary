/**
 * Defaults for every user setting (concept §4, with §8's answers applied),
 * and the small pure lookups over them.
 */

import { type LocalDate, weekdayOf } from "@workspace/dates";
import type { AllowanceRule, DaySchedule, Weekday, WeekSchedule } from "./types";

export const DEFAULT_ROLLOVER_HOUR = 4;
/** A segment open longer than this marks the day "needs review". */
export const DEFAULT_MAX_SESSION_MINUTES = 14 * 60;
/** A punch arriving this much later than its device time is marked edited. */
export const LATE_PUNCH_MINUTES = 10;

const day = (targetMinutes: number, start = "09:00"): DaySchedule => ({ targetMinutes, start });

/** Mon–Thu 9:00 from 09:00, Fri 4:00 from 09:00, Sat–Sun off. */
export const DEFAULT_SCHEDULE: WeekSchedule = [
  day(9 * 60),
  day(9 * 60),
  day(9 * 60),
  day(9 * 60),
  day(4 * 60),
  day(0),
  day(0),
];

export function scheduleFor(schedule: WeekSchedule, date: LocalDate): DaySchedule {
  return schedule[weekdayOf(date) - 1] ?? day(0);
}

/** The scheduled target for `date`, in minutes (before overrides). */
export function scheduledTargetMinutes(schedule: WeekSchedule, date: LocalDate): number {
  return scheduleFor(schedule, date).targetMinutes;
}

export function isScheduledWorkingDay(schedule: WeekSchedule, date: LocalDate): boolean {
  return scheduledTargetMinutes(schedule, date) > 0;
}

/** Total weekly target, in minutes (40:00 by default). */
export function weeklyTargetMinutes(schedule: WeekSchedule): number {
  return schedule.reduce((sum, d) => sum + d.targetMinutes, 0);
}

/** Lunch: 30 min, one continuous use per day, Mon–Thu (no lunch on Friday). */
export const DEFAULT_LUNCH_ALLOWANCE: Omit<AllowanceRule, "id" | "tagId"> = {
  builtin: "lunch",
  name: "Lunch",
  minutes: 30,
  usesPerDay: 1,
  weekdays: [1, 2, 3, 4] as const satisfies readonly Weekday[],
};

/** The allowances that apply on `date`: the snapshot stored on a new work day. */
export function allowancesForDate(
  rules: readonly AllowanceRule[],
  date: LocalDate,
): AllowanceRule[] {
  const wd = weekdayOf(date);
  return rules.filter((r) => r.weekdays.includes(wd) && r.minutes > 0 && r.usesPerDay > 0);
}

/* ── Pay period ─────────────────────────────────────────────────────── */

/**
 * - `weekly` / `biweekly`: fixed-length periods counted from `anchor`
 *   (any period's first day);
 * - `semi_monthly`: 1st–15th and 16th–end of month;
 * - `monthly`: calendar months.
 */
export type PayPeriodKind = "weekly" | "biweekly" | "semi_monthly" | "monthly";

export interface PayPeriodConfig {
  kind: PayPeriodKind;
  /** A date that starts a period (used by weekly and biweekly). */
  anchor: LocalDate;
  /** Payday = period end + this many days (4: the Thursday after a Sunday end). */
  paydayOffsetDays: number;
}

/** Ours: Mon 23 Nov – Sun 6 Dec 2026 is a period, paid Thu 10 Dec. */
export const DEFAULT_PAY_PERIOD: PayPeriodConfig = {
  kind: "biweekly",
  anchor: "2026-11-23",
  paydayOffsetDays: 4,
};

/* ── Display ────────────────────────────────────────────────────────── */

export type HoursFormat = "decimal" | "hm";
export type ClockFormat = "24" | "12";
/** Timesheet rounding step in minutes; 0 = none. Display and export only. */
export type RoundingStep = 0 | 5 | 6 | 15;
export const ROUNDING_STEPS: readonly RoundingStep[] = [0, 5, 6, 15];

export interface DisplayPrefs {
  hoursFormat: HoursFormat;
  decimalPlaces: number;
  clockFormat: ClockFormat;
  rounding: RoundingStep;
  countdownSeconds: boolean;
  showEvenTime: boolean;
  celebrations: boolean;
}

export const DEFAULT_DISPLAY: DisplayPrefs = {
  hoursFormat: "decimal",
  decimalPlaces: 2,
  clockFormat: "24",
  rounding: 0,
  countdownSeconds: true,
  showEvenTime: true,
  celebrations: true,
};

/* ── Reminders ──────────────────────────────────────────────────────── */

export type ReminderKind =
  | "clock_in"
  | "lunch_over"
  | "still_out"
  | "day_complete"
  | "still_clocked_in"
  | "timesheet_due";

export const REMINDER_KINDS: readonly ReminderKind[] = [
  "clock_in",
  "lunch_over",
  "still_out",
  "day_complete",
  "still_clocked_in",
  "timesheet_due",
];

/** Concept §3 "PWA, install and reminders". */
export const DEFAULT_REMINDERS: Readonly<Record<ReminderKind, boolean>> = {
  clock_in: true,
  lunch_over: true,
  still_out: false,
  day_complete: true,
  still_clocked_in: true,
  timesheet_due: true,
};

export const DEFAULT_QUIET_HOURS = { start: "21:30", end: "07:00" } as const;

export type WeekStart = 1 | 7;
export const DEFAULT_WEEK_START: WeekStart = 1;
