/**
 * Calendar and time-zone arithmetic shared by the work-tool apps (lifted
 * from Tidemark; Sandglass is the second consumer).
 *
 * Pure and dependency-free, so a Worker and the browser agree on every
 * date. Local dates are "YYYY-MM-DD" strings; instants are epoch
 * milliseconds. Time-zone conversion uses Intl (workerd, Node and browsers
 * ship full ICU), and calendar maths is done on UTC midnights so no host
 * zone ever leaks in.
 *
 * A "work day" or "journal day" rolls over at a configurable local hour
 * (default 04:00): work until 01:30 still belongs to the previous date.
 */

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** Wall-clock "HH:MM" (24-hour). */
export type LocalTime = string;

/** The local hour at which one day ends and the next begins. */
export const DEFAULT_ROLLOVER_HOUR = 4;

/** "YYYY-MM-DD". */
export type LocalDate = string;

const DAY_MS = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEK_RE = /^(\d{4})-W(\d{2})$/;
const MONTH_RE = /^(\d{4})-(\d{2})$/;

export const WEEKDAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const pad2 = (n: number) => String(n).padStart(2, "0");
/** Years are always four digits: "0999", never "999" (which no regex here accepts). */
const pad4 = (n: number) => String(n).padStart(4, "0");

/**
 * The years Tidemark accepts from clients. JavaScript's Date maps years
 * 0–99 onto 1900–1999, and nothing sensible is journalled outside this.
 */
export const MIN_YEAR = 1900;
export const MAX_YEAR = 2999;

/** True when a "YYYY…" date or period key's year is in MIN_YEAR–MAX_YEAR. */
export function isSupportedYear(value: string): boolean {
  const year = Number(value.slice(0, 4));
  return Number.isInteger(year) && year >= MIN_YEAR && year <= MAX_YEAR;
}

/* ------------------------------------------------------------------------ */
/* Plain calendar dates                                                      */
/* ------------------------------------------------------------------------ */

/** True for a real calendar date in "YYYY-MM-DD" form (rejects 2026-02-30). */
export function isValidDate(value: string): boolean {
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

function utcMidnight(date: LocalDate): number {
  const m = DATE_RE.exec(date);
  if (!m) throw new RangeError(`Invalid date: ${date}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function fromUtcMidnight(ms: number): LocalDate {
  const d = new Date(ms);
  return `${pad4(d.getUTCFullYear())}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return fromUtcMidnight(utcMidnight(date) + days * DAY_MS);
}

/** Whole days from `a` to `b` (positive when b is later). */
export function diffDays(a: LocalDate, b: LocalDate): number {
  return Math.round((utcMidnight(b) - utcMidnight(a)) / DAY_MS);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function weekdayOf(date: LocalDate): Weekday {
  const js = new Date(utcMidnight(date)).getUTCDay();
  return (js === 0 ? 7 : js) as Weekday;
}

export function weekdayName(date: LocalDate): string {
  return WEEKDAY_NAMES[weekdayOf(date) - 1] ?? "";
}

/** Inclusive list of dates from `from` to `to`. */
export function datesBetween(from: LocalDate, to: LocalDate): LocalDate[] {
  const out: LocalDate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export function isWorkingDay(date: LocalDate, workingDays: readonly Weekday[]): boolean {
  return workingDays.includes(weekdayOf(date));
}

/**
 * The most recent working day strictly before `date`. With no working days
 * configured, every day counts, so it is simply the previous day.
 */
export function lastWorkingDayBefore(date: LocalDate, workingDays: readonly Weekday[]): LocalDate {
  for (let i = 1; i <= 7; i++) {
    const d = addDays(date, -i);
    if (workingDays.length === 0 || isWorkingDay(d, workingDays)) return d;
  }
  return addDays(date, -1);
}

/** The first working day strictly after `date` (the next day if none are configured). */
export function nextWorkingDayAfter(date: LocalDate, workingDays: readonly Weekday[]): LocalDate {
  for (let i = 1; i <= 7; i++) {
    const d = addDays(date, i);
    if (workingDays.length === 0 || isWorkingDay(d, workingDays)) return d;
  }
  return addDays(date, 1);
}

/* ------------------------------------------------------------------------ */
/* Time zones                                                                */
/* ------------------------------------------------------------------------ */

export interface ZonedParts {
  date: LocalDate;
  hour: number;
  minute: number;
  second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The wall-clock calendar date and time at `instant` in `timeZone`. */
export function zonedParts(instant: number, timeZone: string): ZonedParts {
  const parts: Record<string, string> = {};
  for (const p of formatterFor(timeZone).formatToParts(new Date(instant))) parts[p.type] = p.value;
  // Some ICU versions render midnight as "24" even with h23.
  const hour = Number(parts.hour) % 24;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour,
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

/** The zone's UTC offset at `instant`, in milliseconds (east positive). */
export function zoneOffsetMs(instant: number, timeZone: string): number {
  const p = zonedParts(instant, timeZone);
  const wall = utcMidnight(p.date) + ((p.hour * 60 + p.minute) * 60 + p.second) * 1000;
  // Offsets are whole minutes in every zone we care about; drop sub-second noise.
  return wall - (instant - (((instant % 1000) + 1000) % 1000));
}

function parseLocalTime(time: LocalTime): number {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m) throw new RangeError(`Invalid time: ${time}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * The instant at which the wall clock in `timeZone` shows `date` `time`.
 *
 * Deterministic around DST transitions (the same rule as Temporal's
 * "compatible" disambiguation):
 * - a time skipped by a spring-forward gap maps to the same distance past
 *   the gap (02:30 in a 02:00→03:00 gap becomes 03:30);
 * - a time repeated by a fall-back overlap maps to its first occurrence.
 */
export function zonedTimeToUtc(date: LocalDate, time: LocalTime, timeZone: string): number {
  const wall = utcMidnight(date) + parseLocalTime(time) * 60_000;
  const before = zoneOffsetMs(wall - DAY_MS, timeZone);
  const after = zoneOffsetMs(wall + DAY_MS, timeZone);
  const candidates = [wall - before, wall - after].filter(
    (t) => t + zoneOffsetMs(t, timeZone) === wall,
  );
  if (candidates.length > 0) return Math.min(...candidates);
  // In a gap: read the wall time with the offset in force before the gap.
  return wall - before;
}

/**
 * The day `instant` belongs to: the local date, rolling over at
 * `rolloverHour` (04:00 by default), so 01:30 belongs to the previous date.
 */
export function localDate(
  instant: number,
  timeZone: string,
  rolloverHour: number = DEFAULT_ROLLOVER_HOUR,
): LocalDate {
  const p = zonedParts(instant, timeZone);
  return p.hour < rolloverHour ? addDays(p.date, -1) : p.date;
}

/** Minutes past local midnight at `instant`. */
export function localMinutes(instant: number, timeZone: string): number {
  const p = zonedParts(instant, timeZone);
  return p.hour * 60 + p.minute;
}

/** Wall-clock "HH:MM" at `instant` in `timeZone` (not rolled over). */
export function localClock(instant: number, timeZone: string): string {
  const p = zonedParts(instant, timeZone);
  return `${pad2(p.hour)}:${pad2(p.minute)}`;
}

/** When day `date` begins: `rolloverHour` (04:00 by default) local time. */
export function dayStart(
  date: LocalDate,
  timeZone: string,
  rolloverHour: number = DEFAULT_ROLLOVER_HOUR,
): number {
  return zonedTimeToUtc(date, `${pad2(rolloverHour)}:00`, timeZone);
}

/** When day `date` ends: the next day's start (23, 24 or 25 hours later around DST). */
export function dayEnd(
  date: LocalDate,
  timeZone: string,
  rolloverHour: number = DEFAULT_ROLLOVER_HOUR,
): number {
  return dayStart(addDays(date, 1), timeZone, rolloverHour);
}

/* ------------------------------------------------------------------------ */
/* ISO weeks and months                                                      */
/* ------------------------------------------------------------------------ */

/** The Monday of the ISO week containing `date`. */
export function mondayOf(date: LocalDate): LocalDate {
  return addDays(date, 1 - weekdayOf(date));
}

/**
 * The first day of the week containing `date`, for weeks starting on
 * `weekStartsOn` (1 = Monday, 7 = Sunday, or any ISO weekday).
 */
export function weekStartOf(date: LocalDate, weekStartsOn: Weekday = 1): LocalDate {
  return addDays(date, -((weekdayOf(date) - weekStartsOn + 7) % 7));
}

/** ISO week key, e.g. "2026-W49". The week belongs to the year of its Thursday. */
export function weekKeyOf(date: LocalDate): string {
  const thursday = addDays(mondayOf(date), 3);
  const year = Number(thursday.slice(0, 4));
  const week = Math.floor(diffDays(`${pad4(year)}-01-01`, thursday) / 7) + 1;
  return `${pad4(year)}-W${pad2(week)}`;
}

export function isValidWeekKey(key: string): boolean {
  const m = WEEK_RE.exec(key);
  if (!m || !isSupportedYear(key)) return false;
  const week = Number(m[2]);
  return week >= 1 && week <= weeksInYear(Number(m[1]));
}

function weeksInYear(year: number): number {
  // A year has 53 ISO weeks when 28 December falls in week 53.
  return Number(weekKeyOf(`${pad4(year)}-12-28`).slice(6));
}

/** Monday–Sunday of an ISO week. */
export function weekRange(key: string): { from: LocalDate; to: LocalDate } {
  const m = WEEK_RE.exec(key);
  if (!m) throw new RangeError(`Invalid week key: ${key}`);
  const year = Number(m[1]);
  const week1Monday = mondayOf(`${pad4(year)}-01-04`);
  const from = addDays(week1Monday, (Number(m[2]) - 1) * 7);
  return { from, to: addDays(from, 6) };
}

export function shiftWeek(key: string, weeks: number): string {
  return weekKeyOf(addDays(weekRange(key).from, weeks * 7));
}

export function monthKeyOf(date: LocalDate): string {
  return date.slice(0, 7);
}

export function isValidMonthKey(key: string): boolean {
  const m = MONTH_RE.exec(key);
  return !!m && isSupportedYear(key) && Number(m[2]) >= 1 && Number(m[2]) <= 12;
}

export function monthRange(key: string): { from: LocalDate; to: LocalDate } {
  const m = MONTH_RE.exec(key);
  if (!m) throw new RangeError(`Invalid month key: ${key}`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const from = `${key}-01`;
  const to = fromUtcMidnight(Date.UTC(year, month, 0));
  return { from, to };
}

export function shiftMonth(key: string, months: number): string {
  const m = MONTH_RE.exec(key);
  if (!m) throw new RangeError(`Invalid month key: ${key}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + months, 1));
  return `${pad4(d.getUTCFullYear())}-${pad2(d.getUTCMonth() + 1)}`;
}

/** The last working day of a month (its last day if no working days are set). */
export function lastWorkingDayOfMonth(key: string, workingDays: readonly Weekday[]): LocalDate {
  const { from, to } = monthRange(key);
  for (let d = to; d >= from; d = addDays(d, -1)) {
    if (workingDays.length === 0 || isWorkingDay(d, workingDays)) return d;
  }
  return to;
}

const SHORT_MONTHS = MONTH_NAMES.map((n) => n.slice(0, 3));

/** "24–30 Nov 2026", "30 Nov – 6 Dec 2026", "29 Dec 2025 – 4 Jan 2026". */
export function weekLabel(key: string): string {
  const { from, to } = weekRange(key);
  const [fy, fm, fd] = from.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = to.split("-").map(Number) as [number, number, number];
  const mon = (m: number) => SHORT_MONTHS[m - 1] ?? "";
  if (fy !== ty) return `${fd} ${mon(fm)} ${fy} – ${td} ${mon(tm)} ${ty}`;
  if (fm !== tm) return `${fd} ${mon(fm)} – ${td} ${mon(tm)} ${ty}`;
  return `${fd}–${td} ${mon(tm)} ${ty}`;
}

/** "November 2026". */
export function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number) as [number, number];
  return `${MONTH_NAMES[m - 1] ?? ""} ${y}`;
}

export function monthName(key: string): string {
  const m = Number(key.slice(5, 7));
  return MONTH_NAMES[m - 1] ?? "";
}
