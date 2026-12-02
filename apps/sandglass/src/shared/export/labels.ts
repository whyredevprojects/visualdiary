/** Date labels and small parsers for the timesheet, history and day view. */

import type { LocalDate } from "@workspace/dates";

const fmt = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });

const LONG = fmt({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
const SHORT = fmt({ weekday: "short", day: "numeric", month: "short" });
const DAY_MONTH = fmt({ day: "numeric", month: "short" });
const DAY_MONTH_YEAR = fmt({ day: "numeric", month: "short", year: "numeric" });

const noon = (date: LocalDate) => new Date(`${date}T12:00:00Z`);

/** "Tuesday 1 December 2026". */
export const longDate = (date: LocalDate): string => LONG.format(noon(date)).replace(",", "");

/** "Tue 1 Dec". */
export const shortDate = (date: LocalDate): string => SHORT.format(noon(date)).replace(",", "");

/** "23 Nov – 6 Dec 2026", "1–15 Dec 2026", "29 Dec 2026 – 11 Jan 2027". */
export function rangeLabel(start: LocalDate, end: LocalDate): string {
  if (start.slice(0, 4) !== end.slice(0, 4)) {
    return `${DAY_MONTH_YEAR.format(noon(start))} – ${DAY_MONTH_YEAR.format(noon(end))}`;
  }
  if (start.slice(0, 7) === end.slice(0, 7)) {
    return `${Number(start.slice(8))}–${DAY_MONTH_YEAR.format(noon(end))}`;
  }
  return `${DAY_MONTH.format(noon(start))} – ${DAY_MONTH_YEAR.format(noon(end))}`;
}

/** Day of the month: "1". */
export const dayOfMonth = (date: LocalDate): string => String(Number(date.slice(8)));

/**
 * Hours typed by a person → whole minutes: "7.5", "7,5", "7:30" and "7"
 * all work; null for anything else or outside 0–24 h.
 */
export function parseHoursInput(value: string): number | null {
  const v = value.trim().replace(",", ".");
  let minutes: number;
  const hm = /^(\d{1,2}):([0-5]\d)$/.exec(v);
  if (hm) minutes = Number(hm[1]) * 60 + Number(hm[2]);
  else if (/^\d{1,2}(\.\d{1,4})?$/.test(v) || /^\.\d{1,4}$/.test(v)) {
    minutes = Math.round(Number(v) * 60);
  } else return null;
  return minutes >= 0 && minutes <= 24 * 60 ? minutes : null;
}

/** Minutes → the text an hours field starts with: 540 → "9", 450 → "7.5". */
export function hoursInputValue(minutes: number): string {
  return String(Math.round((minutes / 60) * 100) / 100);
}
