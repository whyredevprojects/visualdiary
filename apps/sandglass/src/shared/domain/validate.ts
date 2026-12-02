/**
 * Rules for punches and edits (concept §2 "Edits and corrections", "Clock
 * skew and offline"): overlaps, end-before-start and future times are
 * refused; a punch that arrives more than 10 minutes after its device time
 * is kept but marked edited.
 */

import { LATE_PUNCH_MINUTES } from "./settings";
import { type Instant, MINUTE, SECOND } from "./time";

/** Device clocks drift; a punch up to this far "in the future" is accepted as now. */
export const FUTURE_TOLERANCE_MS = 60 * SECOND;

export type IntervalProblem = "end_before_start" | "future" | "overlap";

export const INTERVAL_PROBLEM_MESSAGES: Readonly<Record<IntervalProblem, string>> = {
  end_before_start: "The end is before the start.",
  future: "That time is in the future.",
  overlap: "That overlaps another stretch of the day.",
};

export interface TimeInterval {
  id: string;
  start: Instant;
  /** Null while open (counts as running until now). */
  end: Instant | null;
}

export function isFuture(at: Instant, now: Instant): boolean {
  return at > now + FUTURE_TOLERANCE_MS;
}

export function isLatePunch(deviceAt: Instant, receivedAt: Instant): boolean {
  return receivedAt - deviceAt > LATE_PUNCH_MINUTES * MINUTE;
}

/** Problems with one interval on its own. */
export function intervalProblem(
  interval: Pick<TimeInterval, "start" | "end">,
  now: Instant,
): IntervalProblem | null {
  if (isFuture(interval.start, now) || (interval.end !== null && isFuture(interval.end, now))) {
    return "future";
  }
  if (interval.end !== null && interval.end <= interval.start) return "end_before_start";
  return null;
}

/**
 * The first interval in `others` that overlaps `candidate` (touching ends
 * are fine: a segment may end exactly when an absence starts). Open
 * intervals run until `now`. The candidate's own id is skipped, so an edit
 * can be checked against the day it belongs to.
 */
export function findOverlap(
  candidate: TimeInterval,
  others: readonly TimeInterval[],
  now: Instant,
): TimeInterval | null {
  const cEnd = candidate.end ?? Math.max(now, candidate.start);
  for (const o of others) {
    if (o.id === candidate.id) continue;
    const oEnd = o.end ?? Math.max(now, o.start);
    if (candidate.start < oEnd && o.start < cEnd) return o;
  }
  return null;
}

/** All problems for a candidate interval, in the order they should be reported. */
export function checkInterval(
  candidate: TimeInterval,
  others: readonly TimeInterval[],
  now: Instant,
): IntervalProblem | null {
  return (
    intervalProblem(candidate, now) ?? (findOverlap(candidate, others, now) ? "overlap" : null)
  );
}
