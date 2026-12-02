/**
 * One work day's arithmetic (concept §2 "Time arithmetic" and "Rules for
 * the tricky cases"). Pure: the Worker runs it for DTOs and stats, the
 * browser runs it every second for the countdown, so a reload or a second
 * device always shows the same number (state lives in timestamps, never in
 * a running counter).
 *
 * - Credited  = segment time + allowance-covered absence time (+ override credit).
 * - Remaining = target − credited (≥ 0); Overtime = credited − target (≥ 0).
 * - Lost      = absence time not covered by an allowance, per tag.
 * - Shortfall = what is still remaining once the day is closed.
 *
 * Open items:
 * - An open segment counts up to `now`. If the day has rolled over, or the
 *   segment is longer than the maximum session, the day needs review and
 *   the segment counts only up to the moment the countdown hit zero: never
 *   an invented end, never phantom overtime.
 * - An open absence counts up to `now` (lunch keeps crediting until its
 *   allowance runs out, then the overrun is lost). If the day rolled over
 *   with an absence still open, the absence is dropped: the day ended at
 *   the step-out and its tag explains the shortfall instead.
 */

import { allowanceEndsAt, allowanceLimits, coveredMs } from "./allowance";
import { effectiveTargetMinutes, overrideCreditMinutes } from "./override";
import { DEFAULT_MAX_SESSION_MINUTES } from "./settings";
import { type Instant, minutesToMs } from "./time";
import {
  type Absence,
  type AbsenceKind,
  type DayOverride,
  type LocalDate,
  UNTAGGED,
  type WorkDay,
} from "./types";

export interface DayContext {
  now: Instant;
  /** When this work day rolls over (next day's 04:00); see workDayWindow. */
  dayEnd: Instant;
  maxSessionMinutes?: number;
}

export type DayState = "not_started" | "working" | "lunch" | "away" | "done";

/**
 * Why a day needs review: a segment still open at rollover or past the
 * maximum session, or one closed automatically at zero (`auto_closed`)
 * whose end the user hasn't confirmed.
 */
export type ReviewReason = "open_at_rollover" | "over_max_session" | "auto_closed";

export interface OpenAbsenceInfo {
  id: string;
  kind: AbsenceKind;
  tagId: string | null;
  start: Instant;
  /** The allowance limit for this absence (0 when it draws on none). */
  allowanceMs: number;
  /** When the allowance runs out; null without one. */
  allowanceEndsAt: Instant | null;
  coveredMs: number;
  /** Time beyond the allowance so far (lost). */
  overrunMs: number;
}

export interface DayTotals {
  date: LocalDate;
  state: DayState;
  /** The day is over: "Done for today" was pressed, or it rolled over. */
  closed: boolean;
  targetMs: number;
  /** Segment time, with provisional ends for days that need review. */
  workedMs: number;
  /** Absence time covered by allowances. */
  allowanceMs: number;
  /** Credit from a PTO/sick override (never exported). */
  overrideCreditMs: number;
  creditedMs: number;
  remainingMs: number;
  overtimeMs: number;
  /** credited − target (negative when short). */
  balanceMs: number;
  lostMs: number;
  /** Lost time by tag id (UNTAGGED for absences without a tag). */
  lostByTag: Readonly<Record<string, number>>;
  /** Remaining time once the day is closed; 0 while it is open. */
  shortfallMs: number;
  /** The tag the shortfall is attributed to, if any. */
  shortfallTagId: string | null;
  needsReview: boolean;
  reviewReasons: readonly ReviewReason[];
  /** True when a segment's end is provisional (cut short or closed at zero for review). */
  provisional: boolean;
  /** When credited time reached the target; null if not (yet) reached or met without work. */
  zeroAt: Instant | null;
  firstIn: Instant | null;
  /** End of the last closed segment (or the provisional end). */
  lastOut: Instant | null;
  openSegmentId: string | null;
  openAbsence: OpenAbsenceInfo | null;
  /** Ids of absences dropped because they were open at rollover. */
  droppedAbsenceIds: readonly string[];
  /** Worked + allowance time: what the timesheet exports (override credit excluded). */
  exportMs: number;
}

interface Interval {
  start: Instant;
  end: Instant;
}

const length = (i: Interval) => Math.max(0, i.end - i.start);

/** A work day with no punches: a missed day, a day off, or a future day. */
export function emptyWorkDay(
  date: LocalDate,
  timeZone: string,
  targetMinutes: number,
  override: DayOverride | null = null,
): WorkDay {
  return {
    date,
    timeZone,
    targetMinutes,
    allowances: [],
    segments: [],
    absences: [],
    override,
    closedAt: null,
    shortfallTagId: null,
  };
}

/**
 * When cumulative credit reaches `needMs`, walking the credit intervals in
 * time order from `startCredit` (override credit). Null if never reached.
 */
function reachAt(intervals: readonly Interval[], startCredit: number, needMs: number) {
  if (needMs <= startCredit) return null;
  let credit = startCredit;
  for (const iv of [...intervals].sort((a, b) => a.start - b.start)) {
    const len = length(iv);
    if (credit + len >= needMs) return iv.start + (needMs - credit);
    credit += len;
  }
  return null;
}

export function computeDay(day: WorkDay, ctx: DayContext): DayTotals {
  const { now } = ctx;
  const rolledOver = now >= ctx.dayEnd;
  const maxSessionMs = minutesToMs(ctx.maxSessionMinutes ?? DEFAULT_MAX_SESSION_MINUTES);
  const targetMs = minutesToMs(effectiveTargetMinutes(day.targetMinutes, day.override));
  const overrideCreditMs = minutesToMs(overrideCreditMinutes(day.override));

  /* Absences */
  const limits = allowanceLimits(day);
  const dropped: Absence[] = [];
  const creditIntervals: Interval[] = [];
  const lostByTag: Record<string, number> = {};
  let allowanceMs = 0;
  let lostMs = 0;
  let openAbsence: OpenAbsenceInfo | null = null;

  for (const a of day.absences) {
    if (a.end === null && rolledOver) {
      dropped.push(a);
      continue;
    }
    const end = a.end ?? Math.max(a.start, now);
    const duration = Math.max(0, end - a.start);
    const limit = limits.get(a.id) ?? 0;
    const covered = coveredMs(duration, limit);
    const lost = duration - covered;
    allowanceMs += covered;
    if (covered > 0) creditIntervals.push({ start: a.start, end: a.start + covered });
    if (lost > 0) {
      const key = a.tagId ?? UNTAGGED;
      lostByTag[key] = (lostByTag[key] ?? 0) + lost;
      lostMs += lost;
    }
    if (a.end === null) {
      openAbsence = {
        id: a.id,
        kind: a.kind,
        tagId: a.tagId,
        start: a.start,
        allowanceMs: limit,
        allowanceEndsAt: allowanceEndsAt(a.start, limit),
        coveredMs: covered,
        overrunMs: lost,
      };
    }
  }

  /* Closed segments */
  const segments = [...day.segments].sort((a, b) => a.start - b.start);
  let workedMs = 0;
  let lastOut: Instant | null = null;
  for (const s of segments) {
    if (s.end === null) continue;
    const iv = { start: s.start, end: Math.max(s.start, s.end) };
    workedMs += length(iv);
    creditIntervals.push(iv);
    lastOut = lastOut === null ? iv.end : Math.max(lastOut, iv.end);
  }

  /* Open segments (normally at most one) */
  const reviewReasons = new Set<ReviewReason>();
  let openSegmentId: string | null = null;
  let provisional = segments.some((s) => s.end !== null && s.needsReview === true);
  if (provisional) reviewReasons.add("auto_closed");
  for (const s of segments) {
    if (s.end !== null) continue;
    openSegmentId = s.id;
    const overMax = now - s.start > maxSessionMs;
    if (rolledOver) reviewReasons.add("open_at_rollover");
    if (overMax) reviewReasons.add("over_max_session");
    let end = Math.max(s.start, now);
    if (rolledOver || overMax) {
      // Provisionally counted up to the moment the countdown hit zero.
      const creditBefore = overrideCreditMs + workedMs + allowanceMs;
      const remainingBefore = Math.max(0, targetMs - creditBefore);
      end = Math.min(end, s.start + remainingBefore);
      provisional = true;
      lastOut = lastOut === null ? end : Math.max(lastOut, end);
    }
    const iv = { start: s.start, end };
    workedMs += length(iv);
    creditIntervals.push(iv);
  }

  const creditedMs = workedMs + allowanceMs + overrideCreditMs;
  const balanceMs = creditedMs - targetMs;
  const remainingMs = Math.max(0, -balanceMs);
  const overtimeMs = Math.max(0, balanceMs);

  /* State */
  const openSeg = openSegmentId !== null;
  let state: DayState;
  if (openSeg) state = "working";
  else if (openAbsence) state = openAbsence.kind === "lunch" ? "lunch" : "away";
  else if (day.segments.length === 0) state = rolledOver ? "done" : "not_started";
  else state = "done";
  // A rolled-over day is closed even with a segment left open (it needs
  // review); "done" is only reached with punches or after rollover.
  const closed = rolledOver || state === "done";

  const firstIn = segments[0]?.start ?? null;
  const shortfallMs = closed ? remainingMs : 0;
  const shortfallTagId =
    shortfallMs > 0 ? (day.shortfallTagId ?? dropped.find((a) => a.tagId)?.tagId ?? null) : null;

  return {
    date: day.date,
    state,
    closed,
    targetMs,
    workedMs,
    allowanceMs,
    overrideCreditMs,
    creditedMs,
    remainingMs,
    overtimeMs,
    balanceMs,
    lostMs,
    lostByTag,
    shortfallMs,
    shortfallTagId,
    needsReview: reviewReasons.size > 0,
    reviewReasons: [...reviewReasons],
    provisional,
    zeroAt: reachAt(creditIntervals, overrideCreditMs, targetMs),
    firstIn,
    lastOut,
    openSegmentId,
    openAbsence,
    droppedAbsenceIds: dropped.map((a) => a.id),
    exportMs: workedMs + allowanceMs,
  };
}
