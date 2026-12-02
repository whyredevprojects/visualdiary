/**
 * Which work day an instant belongs to (concept §2 "Crossing midnight",
 * "Time zone"). A work day is the local date of its first clock-in in the
 * user's IANA zone; the day rolls over at 04:00, so work until 01:30
 * belongs to the previous date. Durations always come from instants, so a
 * DST change can never add or remove an hour of work.
 */

import {
  addDays,
  dayEnd,
  dayStart,
  type LocalDate,
  localDate,
  zonedTimeToUtc,
} from "@workspace/dates";
import { DEFAULT_ROLLOVER_HOUR, scheduleFor } from "./settings";
import { type Instant, minutesToMs } from "./time";
import type { WeekSchedule } from "./types";

/** The work day `instant` falls in. */
export function workDateOf(
  instant: Instant,
  timeZone: string,
  rolloverHour: number = DEFAULT_ROLLOVER_HOUR,
): LocalDate {
  return localDate(instant, timeZone, rolloverHour);
}

/** [start, end) of work day `date`: 04:00 local to the next day's 04:00. */
export interface DayWindow {
  start: Instant;
  end: Instant;
}

export function workDayWindow(
  date: LocalDate,
  timeZone: string,
  rolloverHour: number = DEFAULT_ROLLOVER_HOUR,
): DayWindow {
  return {
    start: dayStart(date, timeZone, rolloverHour),
    end: dayEnd(date, timeZone, rolloverHour),
  };
}

/** True once `date` has rolled over at `now`. */
export function hasRolledOver(
  date: LocalDate,
  now: Instant,
  timeZone: string,
  rolloverHour: number = DEFAULT_ROLLOVER_HOUR,
): boolean {
  return now >= dayEnd(date, timeZone, rolloverHour);
}

/**
 * The scheduled start of `date` as an instant. A start before the rollover
 * hour (e.g. 02:00 for a night shift) belongs to the next calendar day.
 */
export function expectedStartAt(
  schedule: WeekSchedule,
  date: LocalDate,
  timeZone: string,
  rolloverHour: number = DEFAULT_ROLLOVER_HOUR,
): Instant {
  const { start } = scheduleFor(schedule, date);
  const hour = Number(start.slice(0, 2));
  const calendarDate = hour < rolloverHour ? addDays(date, 1) : date;
  return zonedTimeToUtc(calendarDate, start, timeZone);
}

/**
 * The scheduled end: expected start + target. Lunch is credited, so a
 * nine-hour day from 09:00 ends at 18:00 with or without lunch.
 */
export function scheduledEndAt(
  schedule: WeekSchedule,
  date: LocalDate,
  timeZone: string,
  targetMinutes: number,
  rolloverHour: number = DEFAULT_ROLLOVER_HOUR,
): Instant {
  return expectedStartAt(schedule, date, timeZone, rolloverHour) + minutesToMs(targetMinutes);
}
