/**
 * Forgotten clock-outs (concept §2 "Forgotten clock-out", "Stepped out and
 * never came back"). Never invent an end time silently: a day with a
 * segment open at rollover, or longer than the maximum session, needs
 * review ("When did you leave on Tuesday?"). Until it is answered,
 * computeDay counts it up to the moment the countdown hit zero.
 */

import type { DayTotals } from "./day";
import type { Instant } from "./time";

export type ReviewEndKind = "zero" | "scheduled_end" | "last_seen";

export interface ReviewEndOption {
  kind: ReviewEndKind;
  at: Instant;
}

export const REVIEW_END_LABELS: Readonly<Record<ReviewEndKind, string>> = {
  zero: "When the full day was spent",
  scheduled_end: "At the scheduled end",
  last_seen: "When the app was last open",
};

export interface ReviewEndInput {
  /** Start of the open segment being resolved. */
  segmentStart: Instant;
  /** DayTotals.zeroAt. */
  zeroAt: Instant | null;
  /** scheduledEndAt(...) for the day. */
  scheduledEnd: Instant | null;
  /** The last time the app was open (settings lastActiveAt), if known. */
  lastSeenAt: Instant | null;
  now: Instant;
}

/**
 * The one-tap answers, in the concept's order, keeping only times after
 * the segment started and not in the future, without duplicates. "A custom
 * time" is always offered by the UI as well.
 */
export function reviewEndOptions(input: ReviewEndInput): ReviewEndOption[] {
  const candidates: [ReviewEndKind, Instant | null][] = [
    ["zero", input.zeroAt],
    ["scheduled_end", input.scheduledEnd],
    ["last_seen", input.lastSeenAt],
  ];
  const out: ReviewEndOption[] = [];
  for (const [kind, at] of candidates) {
    if (at === null || at <= input.segmentStart || at > input.now) continue;
    if (out.some((o) => o.at === at)) continue;
    out.push({ kind, at });
  }
  return out;
}

/** Dates of the days in `days` that need review, oldest first. */
export function datesNeedingReview(days: readonly DayTotals[]): string[] {
  return days
    .filter((d) => d.needsReview)
    .map((d) => d.date)
    .sort();
}
