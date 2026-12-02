/**
 * DTOs for stats and tag management.
 *
 * Endpoints (all behind sign-in):
 *   GET   /stats?range=&key=   StatsDto (range: week | period | month | year | all)
 *   GET   /tags                TagDto[] (archived included, merged excluded)   [foundation contract]
 *   GET   /tags/usage          TagUsageDto[] (every non-merged tag, all time)
 *   POST  /tags                TagDto (201) ← CreateTagInput
 *   PATCH /tags/:id            TagDto ← UpdateTagInput (name, colour, icon, archived)
 *   PUT   /tags/order          TagDto[] ← ReorderTagsInput (every active tag id, in order)
 *   POST  /tags/:id/merge      TagDto[] ← MergeTagInput (repoints rows, archives :id)
 *
 * Durations end in `Ms`; times of day are minutes past local midnight.
 */

import type { LocalDate, OverrideType, Weekday } from "../domain";

export type StatsRange = "week" | "period" | "month" | "year" | "all";
export const STATS_RANGES: readonly StatsRange[] = ["week", "period", "month", "year", "all"];

/** How a bucket of the "hours per day" chart counts. */
export type BucketStatus =
  /** Elapsed and tracked: in every total. */
  | "counted"
  /** Today, still running: drawn, but not in the totals yet. */
  | "open"
  /** After today: only its target is shown. */
  | "future"
  /** Before tracking started: ignored. */
  | "untracked";

/** One bar: a day (week, period, month) or a week (year, all time). */
export interface StatsBucketDto {
  /** The first date in the bucket. */
  key: LocalDate;
  from: LocalDate;
  to: LocalDate;
  status: BucketStatus;
  targetMs: number;
  creditedMs: number;
  workedMs: number;
  allowanceMs: number;
  overrideCreditMs: number;
  overtimeMs: number;
  shortfallMs: number;
  lostMs: number;
  balanceMs: number;
  /** Day buckets only: the day's override, if any. */
  override: OverrideType | null;
  needsReview: boolean;
}

export interface StatsSummaryDto {
  /** Over counted days (elapsed, tracked; today only once it is closed). */
  targetMs: number;
  creditedMs: number;
  balanceMs: number;
  lostMs: number;
  /** lostMs / targetMs; null when the target is 0. */
  lostShare: number | null;
  overtimeMs: number;
  shortfallMs: number;
  workingDays: number;
  daysOnTarget: number;
  needsReviewDays: number;
  /** The whole range's target, future days included ("of 80:00"). */
  rangeTargetMs: number;
  /** Today is in the range and still running (not in the totals yet). */
  todayOpen: boolean;
}

export interface TagStatDto {
  /** A tag id, or UNTAGGED. */
  tagId: string;
  lostMs: number;
  /** Absences that lost time under this tag. */
  count: number;
  /** lostMs / count. */
  avgMs: number;
  /** Shortfall attributed to this tag ("Left early: appointment"). */
  shortfallMs: number;
  shortfallDays: number;
}

export interface WeekdayStatDto {
  weekday: Weekday;
  /** Counted days on this weekday with a target or any credit. */
  days: number;
  avgTargetMs: number;
  avgCreditedMs: number;
  avgLostMs: number;
  avgOvertimeMs: number;
}

export interface LunchStatDto {
  /** Counted days where the lunch allowance applied and work was done. */
  eligibleDays: number;
  /** …of which lunch was taken. */
  takenDays: number;
  /** Average length of a lunch that drew on the allowance; null if none. */
  avgLengthMs: number | null;
  /** Lunches longer than the allowance. */
  overruns: number;
  overrunMs: number;
}

export interface TimesStatDto {
  /** Counted days with a first clock-in. */
  days: number;
  /** Average first clock-in, minutes past local midnight; null with no days. */
  avgStartMin: number | null;
  /** Average expected start on those days. */
  avgExpectedStartMin: number | null;
  /** Days that started more than 5 minutes after the expected start. */
  lateStarts: number;
  /** Average last clock-out (minutes past local midnight; past 24:00 for late nights). */
  avgFinishMin: number | null;
}

export interface RecordsDto {
  longestDay: { date: LocalDate; creditedMs: number } | null;
  longestStretch: { date: LocalDate; ms: number } | null;
  earliestStart: { date: LocalDate; minutes: number } | null;
  totalWorkedMs: number;
  balanceMs: number;
}

export interface BalancePointDto {
  key: LocalDate;
  /** Cumulative balance at the end of this bucket. */
  balanceMs: number;
}

export interface StatsDto {
  range: StatsRange;
  /** The range's key: a week or period start, "YYYY-MM", "YYYY" or "all". */
  key: string;
  from: LocalDate;
  to: LocalDate;
  label: string;
  /** Pay periods: the payday. */
  payday: LocalDate | null;
  prevKey: string | null;
  nextKey: string | null;
  /** The work date the stats were computed on. */
  today: LocalDate;
  isCurrent: boolean;
  granularity: "day" | "week";
  summary: StatsSummaryDto;
  buckets: StatsBucketDto[];
  balanceLine: BalancePointDto[];
  /** Ranked by lost time, then shortfall. */
  lostByTag: TagStatDto[];
  byWeekday: WeekdayStatDto[];
  lunch: LunchStatDto;
  times: TimesStatDto;
  records: RecordsDto;
  computedAt: number;
}

/** Use count and all-time lost time per tag (Tags page). */
export interface TagUsageDto {
  tagId: string;
  /** Absences with this tag plus days whose shortfall it explains. */
  uses: number;
  lostMs: number;
  shortfallMs: number;
}

export type {
  CreateTagInput,
  MergeTagInput,
  ReorderTagsInput,
  UpdateTagInput,
} from "../schemas/stats";
