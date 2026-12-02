/**
 * Wall-clock ↔ instant for day editing. A time typed on work date `date` is
 * read in the day's own zone; a time before the rollover hour (04:00) is the
 * next calendar morning, so "01:30" on Tuesday means early Wednesday, the
 * way the day itself is counted.
 */

import { addDays, type LocalDate, localClock, zonedTimeToUtc } from "@workspace/dates";
import type { Instant } from "../domain";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isTime(value: string): boolean {
  return TIME_RE.test(value);
}

/** "HH:MM" on work date `date` → instant; null for anything that isn't a time. */
export function instantFor(
  date: LocalDate,
  time: string,
  timeZone: string,
  rolloverHour: number,
): Instant | null {
  const t = time.slice(0, 5);
  if (!isTime(t)) return null;
  const calendarDate = Number(t.slice(0, 2)) < rolloverHour ? addDays(date, 1) : date;
  return zonedTimeToUtc(calendarDate, t, timeZone);
}

/** Instant → "HH:MM" in `timeZone` (the value a time input takes). */
export function timeOf(instant: Instant | null, timeZone: string): string {
  return instant === null ? "" : localClock(instant, timeZone);
}
