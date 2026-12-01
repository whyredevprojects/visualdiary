/**
 * Review periods and their writing windows (concept.md §3, "Week" and "Month").
 *
 * - Weekly review: opens Friday 12:00 local of that week and stays
 *   writable until 14 days after the week ends.
 * - Monthly review: opens on the month's last working day at 12:00 local
 *   and stays writable until the end of the following month.
 *
 * "Ends" means the end of that journal day, i.e. 04:00 the next morning,
 * consistent with the day rollover, so a window is open exactly on the
 * journal dates it covers.
 */

import {
  addDays,
  datesBetween,
  dayStart,
  isValidMonthKey,
  isValidWeekKey,
  type LocalDate,
  lastWorkingDayOfMonth,
  monthKeyOf,
  monthLabel,
  monthRange,
  shiftMonth,
  shiftWeek,
  weekKeyOf,
  weekLabel,
  weekRange,
  zonedTimeToUtc,
} from "./dates";
import { LIMITS, type PeriodType, type Weekday } from "./domain";

export type WindowState = "not_open" | "open" | "closed";

export interface ReviewWindow {
  state: WindowState;
  opensAt: number;
  closesAt: number;
}

export function isValidPeriodKey(type: PeriodType, key: string): boolean {
  return type === "week" ? isValidWeekKey(key) : isValidMonthKey(key);
}

export function periodRange(type: PeriodType, key: string): { from: LocalDate; to: LocalDate } {
  return type === "week" ? weekRange(key) : monthRange(key);
}

export function periodLabel(type: PeriodType, key: string): string {
  return type === "week" ? weekLabel(key) : monthLabel(key);
}

export function periodKeyOf(type: PeriodType, date: LocalDate): string {
  return type === "week" ? weekKeyOf(date) : monthKeyOf(date);
}

export function shiftPeriod(type: PeriodType, key: string, by: number): string {
  return type === "week" ? shiftWeek(key, by) : shiftMonth(key, by);
}

/** The local date the review window opens on (at 12:00). */
export function reviewOpenDate(
  type: PeriodType,
  key: string,
  workingDays: readonly Weekday[],
): LocalDate {
  return type === "week"
    ? addDays(weekRange(key).from, 4)
    : lastWorkingDayOfMonth(key, workingDays);
}

export function reviewWindow(
  type: PeriodType,
  key: string,
  timeZone: string,
  workingDays: readonly Weekday[],
  now: number,
): ReviewWindow {
  const opensAt = zonedTimeToUtc(reviewOpenDate(type, key, workingDays), "12:00", timeZone);
  // The first journal day after the window.
  const afterLast =
    type === "week"
      ? addDays(weekRange(key).to, LIMITS.weekReviewGraceDays + 1)
      : addDays(monthRange(shiftMonth(key, 1)).to, 1);
  const closesAt = dayStart(afterLast, timeZone);
  const state: WindowState = now < opensAt ? "not_open" : now < closesAt ? "open" : "closed";
  return { state, opensAt, closesAt };
}

/**
 * Every review period whose window could be open on `today`: this week and
 * the two before it, this month and the previous one.
 */
export function candidateReviewPeriods(today: LocalDate): { type: PeriodType; key: string }[] {
  const week = weekKeyOf(today);
  const month = monthKeyOf(today);
  return [
    { type: "week", key: week },
    { type: "week", key: shiftWeek(week, -1) },
    { type: "week", key: shiftWeek(week, -2) },
    { type: "month", key: month },
    { type: "month", key: shiftMonth(month, -1) },
  ];
}

/**
 * The newest review period of each kind the user skipped ("not this one").
 * A skip lasts until the next period: it covers that period and any older
 * one of the same kind, so skipping this week doesn't surface last week's.
 */
export type SkippedThrough = Partial<Record<PeriodType, string>>;

/** Keys of one kind ("2026-W49", "2026-11") sort chronologically as strings. */
export function isSkipped(skipped: SkippedThrough, type: PeriodType, key: string): boolean {
  const through = skipped[type];
  return through !== undefined && key <= through;
}

/** The ISO weeks overlapping a month, oldest first. */
export function weeksOfMonth(monthKey: string): string[] {
  const { from, to } = monthRange(monthKey);
  return [...new Set(datesBetween(from, to).map(weekKeyOf))];
}
