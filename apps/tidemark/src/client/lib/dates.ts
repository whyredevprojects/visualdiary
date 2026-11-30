/**
 * Calendar-date helpers for the browser. Everything works on "YYYY-MM-DD"
 * strings (local calendar dates, already resolved by the server in the
 * user's time zone) and does its arithmetic in UTC, so the device's own zone
 * never shifts a date. Pure and DOM-free: unit-tested in dates.test.ts.
 */

import type { Weekday } from "../../shared/domain";

const MS_PER_DAY = 86_400_000;

function toUtc(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
}

function fromUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function isIsoDate(value: string | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return fromUtc(toUtc(value)) === value;
}

export function addDays(iso: string, days: number): string {
  return fromUtc(new Date(toUtc(iso).getTime() + days * MS_PER_DAY));
}

/** Whole days from `a` to `b` (positive when b is later). */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtc(b).getTime() - toUtc(a).getTime()) / MS_PER_DAY);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(iso: string): Weekday {
  const day = toUtc(iso).getUTCDay();
  return (day === 0 ? 7 : day) as Weekday;
}

/** Monday of the ISO week containing `iso`. */
export function startOfWeek(iso: string): string {
  return addDays(iso, 1 - isoWeekday(iso));
}

/** ISO week key, e.g. "2026-W49". */
export function weekKeyOf(iso: string): string {
  const thursday = addDays(iso, 4 - isoWeekday(iso));
  const year = Number(thursday.slice(0, 4));
  const week = Math.floor(daysBetween(`${year}-01-01`, thursday) / 7) + 1;
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** Monday and Sunday of an ISO week key. */
export function weekRange(key: string): { from: string; to: string } {
  const match = /^(\d{4})-W(\d{2})$/.exec(key);
  if (!match) throw new Error(`Bad week key: ${key}`);
  const year = Number(match[1]);
  const week = Number(match[2]);
  // Week 1 is the week containing 4 January.
  const week1Monday = startOfWeek(`${year}-01-04`);
  const from = addDays(week1Monday, (week - 1) * 7);
  return { from, to: addDays(from, 6) };
}

export function weekNumber(key: string): number {
  return Number(key.slice(6));
}

/** Month key, e.g. "2026-11". */
export function monthKeyOf(iso: string): string {
  return iso.slice(0, 7);
}

export function monthRange(key: string): { from: string; to: string } {
  const [y, m] = key.split("-").map(Number);
  const last = new Date(Date.UTC(y ?? 1970, m ?? 1, 0)).getUTCDate();
  return { from: `${key}-01`, to: `${key}-${String(last).padStart(2, "0")}` };
}

export function addMonths(key: string, months: number): string {
  const [y, m] = key.split("-").map(Number);
  const date = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1 + months, 1));
  return fromUtc(date).slice(0, 7);
}

/**
 * The previous working day before `iso`, given the user's working days.
 * Falls back to the previous calendar day when no working days are set.
 */
export function previousWorkingDay(iso: string, workingDays: readonly Weekday[]): string {
  if (workingDays.length === 0) return addDays(iso, -1);
  let day = addDays(iso, -1);
  for (let i = 0; i < 7; i++) {
    if (workingDays.includes(isoWeekday(day))) return day;
    day = addDays(day, -1);
  }
  return addDays(iso, -1);
}

const WEEKDAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export function weekdayName(iso: string): string {
  return WEEKDAY_NAMES[isoWeekday(iso) - 1] ?? "";
}

/**
 * How the morning prompts refer to the last working day (concept §3):
 * "yesterday" when it was the previous calendar day, else "on Friday".
 */
export function lastWorkingDayPhrase(iso: string, workingDays: readonly Weekday[]): string {
  const previous = previousWorkingDay(iso, workingDays);
  return daysBetween(previous, iso) === 1 ? "yesterday" : `on ${weekdayName(previous)}`;
}

const fmt = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
const longFmt = fmt({ weekday: "long", day: "numeric", month: "long" });
const longYearFmt = fmt({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
const shortFmt = fmt({ weekday: "short", day: "numeric", month: "short" });
const dayMonthFmt = fmt({ day: "numeric", month: "short" });
const monthFmt = fmt({ month: "long", year: "numeric" });

/** "Monday 30 November" (adds the year when it differs from `currentYear`). */
export function formatLongDate(iso: string, currentYear?: string): string {
  const withYear = currentYear !== undefined && iso.slice(0, 4) !== currentYear;
  return (withYear ? longYearFmt : longFmt).format(toUtc(iso)).replace(",", "");
}

/** "Mon 30 Nov" */
export function formatShortDate(iso: string): string {
  return shortFmt.format(toUtc(iso)).replace(",", "");
}

/** "30 Nov" */
export function formatDayMonth(iso: string): string {
  return dayMonthFmt.format(toUtc(iso));
}

/** "November 2026" */
export function formatMonth(key: string): string {
  return monthFmt.format(toUtc(`${key}-01`));
}

/** "Week 49 · 30 Nov–6 Dec" */
export function formatWeekTitle(key: string): string {
  const { from, to } = weekRange(key);
  return `Week ${weekNumber(key)} · ${formatDayMonth(from)}–${formatDayMonth(to)}`;
}

/** Greeting by local hour. */
export function greeting(hour: number): string {
  if (hour < 12 && hour >= 4) return "Good morning";
  if (hour >= 12 && hour < 17) return "Good afternoon";
  return "Good evening";
}

/** "HH:MM" options in 15-minute steps, 00:00 … 23:45. */
export function quarterHourTimes(): string[] {
  const out: string[] = [];
  for (let h = 0; h < 24; h++) {
    for (const m of [0, 15, 30, 45]) {
      out.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
    }
  }
  return out;
}

/** Rounds "HH:MM" to the nearest 15 minutes (wrapping at midnight). */
export function roundToQuarter(time: string): string {
  const [h, m] = time.split(":").map(Number);
  const total = Math.round(((h ?? 0) * 60 + (m ?? 0)) / 15) * 15;
  const wrapped = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
}

/** "08:30" → "8:30" for display. */
export function formatTime(time: string): string {
  return time.replace(/^0(\d)/, "$1");
}
