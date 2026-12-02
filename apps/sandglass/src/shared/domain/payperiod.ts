/**
 * Pay periods (concept §2 "Pay period", §8.5): every period is derived from
 * the length, an anchor and the payday offset; nothing is stored per period
 * except "submitted on". Ours: 14 days from Mon 23 Nov 2026, paid the
 * Thursday after the period ends (end + 4 days).
 */

import { addDays, diffDays, type LocalDate, monthRange } from "@workspace/dates";
import { isScheduledWorkingDay, type PayPeriodConfig } from "./settings";
import type { WeekSchedule } from "./types";

export interface PayPeriod {
  /** The first day; also the period's key. */
  start: LocalDate;
  /** The last day (inclusive). */
  end: LocalDate;
  payday: LocalDate;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

function lengthDays(config: PayPeriodConfig): number | null {
  if (config.kind === "weekly") return 7;
  if (config.kind === "biweekly") return 14;
  return null;
}

function bounds(date: LocalDate, config: PayPeriodConfig): { start: LocalDate; end: LocalDate } {
  const len = lengthDays(config);
  if (len !== null) {
    const start = addDays(date, -mod(diffDays(config.anchor, date), len));
    return { start, end: addDays(start, len - 1) };
  }
  const month = monthRange(date.slice(0, 7));
  if (config.kind === "monthly") return { start: month.from, end: month.to };
  // semi_monthly
  const mid = `${date.slice(0, 7)}-15`;
  return date <= mid ? { start: month.from, end: mid } : { start: addDays(mid, 1), end: month.to };
}

/** The pay period containing `date`. */
export function payPeriodContaining(date: LocalDate, config: PayPeriodConfig): PayPeriod {
  const { start, end } = bounds(date, config);
  return { start, end, payday: addDays(end, config.paydayOffsetDays) };
}

/** The period that starts on `key`, or null if no period starts that day. */
export function payPeriodByKey(key: LocalDate, config: PayPeriodConfig): PayPeriod | null {
  const p = payPeriodContaining(key, config);
  return p.start === key ? p : null;
}

/** The period `n` periods after (or before, n < 0) `period`. */
export function shiftPayPeriod(period: PayPeriod, n: number, config: PayPeriodConfig): PayPeriod {
  let p = period;
  for (let i = 0; i < Math.abs(n); i++) {
    p = payPeriodContaining(n > 0 ? addDays(p.end, 1) : addDays(p.start, -1), config);
  }
  return p;
}

/** Every period overlapping [from, to], in order. */
export function payPeriodsBetween(
  from: LocalDate,
  to: LocalDate,
  config: PayPeriodConfig,
): PayPeriod[] {
  const out: PayPeriod[] = [];
  for (let p = payPeriodContaining(from, config); p.start <= to; ) {
    out.push(p);
    p = payPeriodContaining(addDays(p.end, 1), config);
  }
  return out;
}

/** The last scheduled working day of a period ("Timesheet due" fires on it); null if none. */
export function lastWorkingDayOfPeriod(
  period: PayPeriod,
  schedule: WeekSchedule,
): LocalDate | null {
  for (let d = period.end; d >= period.start; d = addDays(d, -1)) {
    if (isScheduledWorkingDay(schedule, d)) return d;
  }
  return null;
}
