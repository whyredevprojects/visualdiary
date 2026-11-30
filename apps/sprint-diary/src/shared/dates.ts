/**
 * Calendar helpers for ISO dates ("YYYY-MM-DD").
 *
 * Sprint days are calendar dates, not instants, so all arithmetic happens in
 * UTC on midnight timestamps. That sidesteps DST shifts and makes the result
 * independent of the server's or the browser's time zone.
 */

import { WORKDAYS_PER_WEEK } from "./domain";

export type IsoDate = string;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/**
 * Years outside this range are rejected: they serve no diary, and dates past
 * 9999 don't fit the four-digit format that string comparison relies on.
 */
const MIN_YEAR = 1900;
const MAX_YEAR = 2999;

export function isIsoDate(value: string): value is IsoDate {
  const match = ISO_DATE_RE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match;
  if (Number(y) < MIN_YEAR || Number(y) > MAX_YEAR) return false;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  // Rejects overflow like 2026-02-31, which Date would silently roll over.
  return toIsoDate(date) === value;
}

function toUtcDate(iso: IsoDate): Date {
  if (!isIsoDate(iso)) throw new RangeError(`Invalid ISO date: ${iso}`);
  return new Date(`${iso}T00:00:00Z`);
}

function toIsoDate(date: Date): IsoDate {
  return date.toISOString().slice(0, 10);
}

export function addDays(iso: IsoDate, days: number): IsoDate {
  return toIsoDate(new Date(toUtcDate(iso).getTime() + days * DAY_MS));
}

/** 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(iso: IsoDate): number {
  return toUtcDate(iso).getUTCDay();
}

export function isMonday(iso: IsoDate): boolean {
  return dayOfWeek(iso) === 1;
}

export function isWeekday(iso: IsoDate): boolean {
  const dow = dayOfWeek(iso);
  return dow >= 1 && dow <= 5;
}

/** The Monday of the week containing `iso` (weeks start on Monday). */
export function mondayOf(iso: IsoDate): IsoDate {
  const dow = dayOfWeek(iso);
  return addDays(iso, dow === 0 ? -6 : 1 - dow);
}

/** Whole days from `a` to `b` (positive when `b` is later). */
export function daysBetween(a: IsoDate, b: IsoDate): number {
  return Math.round((toUtcDate(b).getTime() - toUtcDate(a).getTime()) / DAY_MS);
}

/** Every weekday in a sprint, in order. `startDate` must be a Monday. */
export function sprintDays(startDate: IsoDate, weeks: number): IsoDate[] {
  const days: IsoDate[] = [];
  for (let w = 0; w < weeks; w++) {
    for (let d = 0; d < WORKDAYS_PER_WEEK; d++) {
      days.push(addDays(startDate, w * 7 + d));
    }
  }
  return days;
}

/** The last weekday (Friday) of a sprint. */
export function sprintEndDate(startDate: IsoDate, weeks: number): IsoDate {
  return addDays(startDate, weeks * 7 - 3);
}

/** Today's date in the runtime's local time zone (use in the browser). */
export function localToday(now: Date = new Date()): IsoDate {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * The sprint day closest to `today`: today itself on a weekday inside the
 * sprint, the preceding Friday on a weekend, or the nearest end otherwise.
 */
export function nearestSprintDay(days: readonly IsoDate[], today: IsoDate): IsoDate | undefined {
  const first = days[0];
  const last = days[days.length - 1];
  if (first === undefined || last === undefined) return undefined;
  if (today <= first) return first;
  if (today >= last) return last;
  let candidate = first;
  for (const day of days) {
    if (day > today) break;
    candidate = day;
  }
  return candidate;
}
