/**
 * Balances over ranges (concept §2 "Daily or weekly targets: both"). The
 * countdown is daily; the week line sits under it; the "leave even" time
 * shows what it takes to pay back an earlier short day. The daily target
 * never moves.
 */

import type { DayTotals } from "./day";
import type { Instant } from "./time";
import type { LocalDate } from "./types";

export interface RangeSummary {
  targetMs: number;
  creditedMs: number;
  /** Σ (credited − target). */
  balanceMs: number;
  workedMs: number;
  allowanceMs: number;
  overrideCreditMs: number;
  lostMs: number;
  overtimeMs: number;
  shortfallMs: number;
  lostByTag: Record<string, number>;
  /** Days with a target > 0. */
  workingDays: number;
  /** Working days closed at zero or better ("days on target"). */
  daysOnTarget: number;
  needsReviewDays: number;
}

export function summarizeDays(days: readonly DayTotals[]): RangeSummary {
  const out: RangeSummary = {
    targetMs: 0,
    creditedMs: 0,
    balanceMs: 0,
    workedMs: 0,
    allowanceMs: 0,
    overrideCreditMs: 0,
    lostMs: 0,
    overtimeMs: 0,
    shortfallMs: 0,
    lostByTag: {},
    workingDays: 0,
    daysOnTarget: 0,
    needsReviewDays: 0,
  };
  for (const d of days) {
    out.targetMs += d.targetMs;
    out.creditedMs += d.creditedMs;
    out.balanceMs += d.balanceMs;
    out.workedMs += d.workedMs;
    out.allowanceMs += d.allowanceMs;
    out.overrideCreditMs += d.overrideCreditMs;
    out.lostMs += d.lostMs;
    out.overtimeMs += d.overtimeMs;
    out.shortfallMs += d.shortfallMs;
    for (const [tag, ms] of Object.entries(d.lostByTag)) {
      out.lostByTag[tag] = (out.lostByTag[tag] ?? 0) + ms;
    }
    if (d.targetMs > 0) {
      out.workingDays += 1;
      if (d.balanceMs >= 0) out.daysOnTarget += 1;
    }
    if (d.needsReview) out.needsReviewDays += 1;
  }
  return out;
}

export interface WeekLine {
  /** Credited so far this week (today live). */
  creditedMs: number;
  /** The whole week's target, future days included ("of 40:00"). */
  targetMs: number;
  /** Balance of the week's days before today. */
  priorBalanceMs: number;
  /**
   * "ahead" (> 0) or "behind" (< 0): the days before today, plus today's
   * full balance once today is closed, or only today's overtime while it
   * is still open (an unfinished day isn't "behind" yet).
   */
  aheadMs: number;
}

/**
 * `days` are the week's days (any order, typically from weekStartOf); days
 * before `since` (when tracking started) are ignored entirely.
 */
export function weekLine(
  days: readonly DayTotals[],
  today: LocalDate,
  since: LocalDate | null = null,
): WeekLine {
  let creditedMs = 0;
  let targetMs = 0;
  let priorBalanceMs = 0;
  let todayPart = 0;
  for (const d of days) {
    if (since !== null && d.date < since) continue;
    targetMs += d.targetMs;
    if (d.date > today) continue;
    creditedMs += d.creditedMs;
    if (d.date < today) priorBalanceMs += d.balanceMs;
    else todayPart = d.closed ? d.balanceMs : Math.max(0, d.balanceMs);
  }
  return { creditedMs, targetMs, priorBalanceMs, aheadMs: priorBalanceMs + todayPart };
}

/** "Done at 18:05": now + remaining while there is time left; null otherwise. */
export function finishAt(today: DayTotals, now: Instant): Instant | null {
  return today.remainingMs > 0 && !today.closed ? now + today.remainingMs : null;
}

/**
 * "even for the week at 18:25": when the week's balance (earlier days plus
 * today) reaches zero, if that is still ahead of `now` and differs from the
 * finish time. Null when the earlier days are even, or the week is already
 * even or better.
 */
export function leaveEvenAt(
  today: DayTotals,
  priorBalanceMs: number,
  now: Instant,
): Instant | null {
  if (priorBalanceMs === 0 || today.closed) return null;
  const toEven = -(priorBalanceMs + today.balanceMs);
  return toEven > 0 ? now + toEven : null;
}
