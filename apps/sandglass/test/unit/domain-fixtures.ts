/** Builders for domain tests: readable days in Europe/Amsterdam. */

import { addDays, zonedTimeToUtc } from "@workspace/dates";
import {
  type Absence,
  type AllowanceRule,
  allowancesForDate,
  computeDay,
  type DayOverride,
  type DayTotals,
  DEFAULT_LUNCH_ALLOWANCE,
  DEFAULT_SCHEDULE,
  type Instant,
  type LocalDate,
  type Segment,
  scheduledTargetMinutes,
  type WorkDay,
  workDayWindow,
} from "../../src/shared/domain";

export const ZONE = "Europe/Amsterdam";
/** Mon 30 Nov 2026 … Sun 6 Dec 2026. */
export const MON = "2026-11-30";
export const TUE = "2026-12-01";
export const FRI = "2026-12-04";
export const SAT = "2026-12-05";

export const LUNCH_TAG = "tag-lunch";
export const ERRAND_TAG = "tag-errand";
export const LUNCH: AllowanceRule = {
  ...DEFAULT_LUNCH_ALLOWANCE,
  id: "al-lunch",
  tagId: LUNCH_TAG,
};

/** Wall clock on `date` (a time before 04:00 is the next calendar morning). */
export function at(date: LocalDate, time: string, zone = ZONE): Instant {
  const hour = Number(time.slice(0, 2));
  return zonedTimeToUtc(hour < 4 ? addDays(date, 1) : date, time, zone);
}

let n = 0;
export function seg(date: LocalDate, from: string, to: string | null): Segment {
  return { id: `s${++n}`, start: at(date, from), end: to === null ? null : at(date, to) };
}

export function absence(
  date: LocalDate,
  from: string,
  to: string | null,
  extra: Partial<Absence> = {},
): Absence {
  return {
    id: `a${++n}`,
    start: at(date, from),
    end: to === null ? null : at(date, to),
    kind: "away",
    tagId: null,
    allowanceId: null,
    ...extra,
  };
}

export function lunch(date: LocalDate, from: string, to: string | null): Absence {
  return absence(date, from, to, { kind: "lunch", tagId: LUNCH_TAG, allowanceId: LUNCH.id });
}

export function day(
  date: LocalDate,
  parts: { segments?: Segment[]; absences?: Absence[] } = {},
  extra: Partial<WorkDay> = {},
): WorkDay {
  return {
    date,
    timeZone: ZONE,
    targetMinutes: scheduledTargetMinutes(DEFAULT_SCHEDULE, date),
    allowances: allowancesForDate([LUNCH], date),
    segments: parts.segments ?? [],
    absences: parts.absences ?? [],
    override: null,
    closedAt: null,
    shortfallTagId: null,
    ...extra,
  };
}

export function compute(d: WorkDay, now: Instant, maxSessionMinutes?: number): DayTotals {
  return computeDay(d, {
    now,
    dayEnd: workDayWindow(d.date, d.timeZone).end,
    ...(maxSessionMinutes !== undefined ? { maxSessionMinutes } : {}),
  });
}

export const pto = (minutes = 540): DayOverride => ({
  type: "pto",
  targetMinutes: null,
  creditedMinutes: minutes,
  note: null,
});

export const H = (h: number, m = 0) => (h * 60 + m) * 60_000;
