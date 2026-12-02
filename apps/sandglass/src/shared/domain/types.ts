/**
 * The Sandglass domain (docs/sandglass/concept.md §2). Plain data shapes,
 * shared by the Worker and the browser; nothing here knows about D1 or
 * React. Rows from the database are mapped onto these before any arithmetic.
 */

import type { LocalDate, LocalTime, Weekday } from "@workspace/dates";
import type { Instant } from "./time";

export type { LocalDate, LocalTime, Weekday } from "@workspace/dates";

/** One continuous stretch of work. `end` is null while clocked in. */
export interface Segment {
  id: string;
  start: Instant;
  end: Instant | null;
  /**
   * Closed automatically at the moment the countdown hit zero (a forgotten
   * clock-out, so the next day could start). The day still needs review.
   */
  needsReview?: boolean;
}

/**
 * Why an absence exists:
 * - `lunch`: the Lunch button (may draw on the lunch allowance);
 * - `away`: Step out;
 * - `gap`: clocking in again after "Done for today" (asked to tag it).
 */
export type AbsenceKind = "lunch" | "away" | "gap";

/** The gap between two segments of one day. `end` is null while away. */
export interface Absence {
  id: string;
  start: Instant;
  end: Instant | null;
  kind: AbsenceKind;
  tagId: string | null;
  /** The allowance this absence draws on (decided when it starts), if any. */
  allowanceId: string | null;
}

/**
 * A paid absence budget, e.g. Lunch: 30 minutes, one use per day, Mon–Thu.
 * One use is one continuous absence; it cannot be split.
 */
export interface AllowanceRule {
  id: string;
  /** "lunch" for the built-in Lunch allowance (drives the Lunch button). */
  builtin: "lunch" | null;
  name: string;
  minutes: number;
  usesPerDay: number;
  /** ISO weekdays the allowance applies on. */
  weekdays: readonly Weekday[];
  /** The tag its absences get (Lunch). */
  tagId: string | null;
}

export type OverrideType = "holiday" | "pto" | "sick" | "custom";

/** A one-off change for a date (concept §2 "Day override"). */
export interface DayOverride {
  type: OverrideType;
  /**
   * The day's target in minutes. `custom` sets it; `holiday` forces 0; for
   * `pto` and `sick` null keeps the scheduled target.
   */
  targetMinutes: number | null;
  /** Hours credited without work (PTO = the full target by default). Never exported. */
  creditedMinutes: number;
  note: string | null;
}

/** One weekday of the schedule. */
export interface DaySchedule {
  targetMinutes: number;
  /** Expected start, "HH:MM". */
  start: LocalTime;
}

/** Seven entries, Monday first (index = ISO weekday − 1). */
export type WeekSchedule = readonly [
  DaySchedule,
  DaySchedule,
  DaySchedule,
  DaySchedule,
  DaySchedule,
  DaySchedule,
  DaySchedule,
];

/**
 * Everything the arithmetic needs about one work day. The target and the
 * allowances are snapshots taken when the day was created, so changing the
 * schedule never rewrites history.
 */
export interface WorkDay {
  date: LocalDate;
  /** The zone of the day's first punch; wall-clock times display in it. */
  timeZone: string;
  /** Scheduled target in minutes, before any override. */
  targetMinutes: number;
  /** Allowances that apply on this date (already filtered by weekday). */
  allowances: readonly AllowanceRule[];
  segments: readonly Segment[];
  absences: readonly Absence[];
  override: DayOverride | null;
  /** When "Done for today" was pressed (cleared by clocking in again). */
  closedAt: Instant | null;
  /** Tag given to a shortfall ("Left early: appointment"). */
  shortfallTagId: string | null;
}

/** The key lost time is grouped under when an absence has no tag. */
export const UNTAGGED = "untagged";
