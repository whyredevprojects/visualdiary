/**
 * Stats ranges (concept §3 "Stats": Week · Pay period · Month · Year ·
 * All time, with previous/next). Pure: the Worker resolves the requested
 * range with these and the page builds its links from the same keys.
 *
 * Keys: week → the week's first day; period → the pay period's first day;
 * month → "YYYY-MM"; year → "YYYY"; all → "all". A date that is not a week
 * or period start is accepted and moved to the start of its range.
 */

import {
  addDays,
  isValidDate,
  isValidMonthKey,
  type LocalDate,
  monthKeyOf,
  monthLabel,
  monthRange,
  shiftMonth,
  weekdayOf,
  weekStartOf,
} from "@workspace/dates";
import type { StatsRange } from "../api/stats";
import {
  type PayPeriodConfig,
  payPeriodContaining,
  shiftPayPeriod,
  type WeekStart,
} from "../domain";

export interface RangeOptions {
  weekStartsOn: WeekStart;
  payPeriod: PayPeriodConfig;
  /** First tracked date; nothing before it is offered. */
  trackingSince: LocalDate;
}

export interface ResolvedRange {
  range: StatsRange;
  key: string;
  from: LocalDate;
  to: LocalDate;
  label: string;
  payday: LocalDate | null;
  prevKey: string | null;
  nextKey: string | null;
  isCurrent: boolean;
  granularity: "day" | "week";
}

interface Span {
  key: string;
  from: LocalDate;
  to: LocalDate;
  payday: LocalDate | null;
}

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
const SHORT_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const day = (d: LocalDate) => Number(d.slice(8, 10));
const mon = (d: LocalDate) => SHORT_MONTHS[Number(d.slice(5, 7)) - 1] ?? "";
const year = (d: LocalDate) => d.slice(0, 4);

/** "1 Dec 2026". */
export function dateLabel(d: LocalDate): string {
  return `${day(d)} ${mon(d)} ${year(d)}`;
}

/** "Tue 1 Dec". */
export function weekdayDateLabel(d: LocalDate): string {
  return `${SHORT_WEEKDAYS[weekdayOf(d) - 1] ?? ""} ${day(d)} ${mon(d)}`;
}

/** "30 Nov – 6 Dec 2026", "1–15 Dec 2026", "29 Dec 2025 – 4 Jan 2026". */
export function spanLabel(from: LocalDate, to: LocalDate): string {
  if (from === to) return dateLabel(from);
  if (year(from) !== year(to)) return `${dateLabel(from)} – ${dateLabel(to)}`;
  if (mon(from) === mon(to)) return `${day(from)}–${day(to)} ${mon(to)} ${year(to)}`;
  return `${day(from)} ${mon(from)} – ${day(to)} ${mon(to)} ${year(to)}`;
}

/** The later of two "YYYY-MM-DD" dates. */
export function laterDate(a: LocalDate, b: LocalDate): LocalDate {
  return a.localeCompare(b) >= 0 ? a : b;
}

/** "All time" reaches back at most this far (about ten years), to bound the work. */
export const ALL_TIME_MAX_DAYS = 3660;

const YEAR_RE = /^\d{4}$/;

/** The span `key` names, or null if the key is malformed. */
function spanOf(range: StatsRange, key: string, opts: RangeOptions, today: LocalDate): Span | null {
  switch (range) {
    case "week": {
      if (!isValidDate(key)) return null;
      const from = weekStartOf(key, opts.weekStartsOn);
      return { key: from, from, to: addDays(from, 6), payday: null };
    }
    case "period": {
      if (!isValidDate(key)) return null;
      const p = payPeriodContaining(key, opts.payPeriod);
      return { key: p.start, from: p.start, to: p.end, payday: p.payday };
    }
    case "month": {
      if (!isValidMonthKey(key)) return null;
      const { from, to } = monthRange(key);
      return { key, from, to, payday: null };
    }
    case "year": {
      if (!YEAR_RE.test(key) || key < "1900" || key > "2999") return null;
      return { key, from: `${key}-01-01`, to: `${key}-12-31`, payday: null };
    }
    case "all": {
      const floor = addDays(today, 1 - ALL_TIME_MAX_DAYS);
      const since = laterDate(opts.trackingSince, floor);
      const from = since <= today ? since : today;
      return { key: "all", from, to: today, payday: null };
    }
  }
}

/** The key of the range containing `date`. */
export function keyContaining(range: StatsRange, date: LocalDate, opts: RangeOptions): string {
  switch (range) {
    case "week":
      return weekStartOf(date, opts.weekStartsOn);
    case "period":
      return payPeriodContaining(date, opts.payPeriod).start;
    case "month":
      return monthKeyOf(date);
    case "year":
      return year(date);
    case "all":
      return "all";
  }
}

function shiftKey(range: StatsRange, span: Span, n: 1 | -1, opts: RangeOptions): string | null {
  switch (range) {
    case "week":
      return addDays(span.from, 7 * n);
    case "period":
      return shiftPayPeriod(
        { start: span.from, end: span.to, payday: span.payday ?? span.to },
        n,
        opts.payPeriod,
      ).start;
    case "month":
      return shiftMonth(span.key, n);
    case "year":
      return String(Number(span.key) + n).padStart(4, "0");
    case "all":
      return null;
  }
}

function labelOf(range: StatsRange, span: Span): string {
  switch (range) {
    case "month":
      return monthLabel(span.key);
    case "year":
      return span.key;
    case "all":
      return `Since ${dateLabel(span.from)}`;
    default:
      return spanLabel(span.from, span.to);
  }
}

/**
 * Resolves `range` + `key` (the current range when `key` is missing) on
 * `today`. Null when the key is malformed. Previous stops at the range
 * holding `trackingSince`; next stops at the range holding today.
 */
export function resolveRange(
  range: StatsRange,
  key: string | undefined,
  today: LocalDate,
  opts: RangeOptions,
): ResolvedRange | null {
  const span = spanOf(range, key || keyContaining(range, today, opts), opts, today);
  if (!span) return null;
  const prev = shiftKey(range, span, -1, opts);
  const next = shiftKey(range, span, 1, opts);
  const prevSpan = prev === null ? null : spanOf(range, prev, opts, today);
  const nextSpan = next === null ? null : spanOf(range, next, opts, today);
  return {
    range,
    key: span.key,
    from: span.from,
    to: span.to,
    label: labelOf(range, span),
    payday: span.payday,
    prevKey: prevSpan && prevSpan.to >= opts.trackingSince ? prevSpan.key : null,
    nextKey: nextSpan && nextSpan.from <= today ? nextSpan.key : null,
    isCurrent: span.from <= today && today <= span.to,
    granularity: range === "year" || range === "all" ? "week" : "day",
  };
}
