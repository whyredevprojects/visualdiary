/**
 * Stats aggregation (concept §5). Pure: takes the domain's per-day view
 * (WorkDay + its DayTotals from computeDay) and adds it up for one range.
 * All arithmetic of a single day stays in src/shared/domain; this only
 * sums, groups and averages what computeDay produced.
 *
 * Which days count:
 * - days before `trackingSince` are ignored ("untracked");
 * - days after `today` show only their target ("future");
 * - today counts once it is closed; while it runs it is drawn ("open") but
 *   left out of the totals, so a half-done day never reads as "behind".
 */

import { addDays, type LocalDate, localMinutes, weekdayOf, weekStartOf } from "@workspace/dates";
import type {
  BalancePointDto,
  BucketStatus,
  LunchStatDto,
  RecordsDto,
  StatsBucketDto,
  StatsSummaryDto,
  TagStatDto,
  TagUsageDto,
  TimesStatDto,
  WeekdayStatDto,
} from "../api/stats";
import {
  allowanceLimits,
  coveredMs,
  type DayTotals,
  type Instant,
  lunchAllowanceOf,
  scheduleFor,
  summarizeDays,
  UNTAGGED,
  type WeekSchedule,
  type WeekStart,
  type WorkDay,
} from "../domain";

export interface StatsDayInput {
  day: WorkDay;
  totals: DayTotals;
}

export interface AggregateOptions {
  today: LocalDate;
  now: Instant;
  trackingSince: LocalDate;
  weekStartsOn: WeekStart;
  granularity: "day" | "week";
  rolloverHour: number;
  /** For the expected start (the schedule today; starts are not snapshotted). */
  schedule: WeekSchedule;
}

export interface Aggregate {
  summary: StatsSummaryDto;
  buckets: StatsBucketDto[];
  balanceLine: BalancePointDto[];
  lostByTag: TagStatDto[];
  byWeekday: WeekdayStatDto[];
  lunch: LunchStatDto;
  times: TimesStatDto;
  records: RecordsDto;
}

const LATE_GRACE_MIN = 5;

export function dayStatus(
  input: StatsDayInput,
  opts: Pick<AggregateOptions, "today" | "trackingSince">,
): BucketStatus {
  const { date } = input.day;
  if (date < opts.trackingSince) return "untracked";
  if (date > opts.today) return "future";
  if (date === opts.today && !input.totals.closed) return "open";
  return "counted";
}

/** One absence's span as computeDay counts it (null when it was dropped at rollover). */
interface AbsenceSpan {
  id: string;
  tagId: string | null;
  kind: WorkDay["absences"][number]["kind"];
  allowanceId: string | null;
  durationMs: number;
  limitMs: number;
  lostMs: number;
}

function absenceSpans(input: StatsDayInput, now: Instant): AbsenceSpan[] {
  const dropped = new Set(input.totals.droppedAbsenceIds);
  const limits = allowanceLimits(input.day);
  const out: AbsenceSpan[] = [];
  for (const a of input.day.absences) {
    if (dropped.has(a.id)) continue;
    const end = a.end ?? Math.max(a.start, now);
    const durationMs = Math.max(0, end - a.start);
    const limitMs = limits.get(a.id) ?? 0;
    out.push({
      id: a.id,
      tagId: a.tagId,
      kind: a.kind,
      allowanceId: a.allowanceId,
      durationMs,
      limitMs,
      lostMs: durationMs - coveredMs(durationMs, limitMs),
    });
  }
  return out;
}

/** Minutes past the local midnight of the work date (a 01:30 finish is 25:30). */
function clockMinutes(instant: Instant, day: WorkDay, rolloverHour: number): number {
  const m = localMinutes(instant, day.timeZone);
  return m < rolloverHour * 60 ? m + 24 * 60 : m;
}

const hm = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

function emptyBucket(key: LocalDate, from: LocalDate, to: LocalDate): StatsBucketDto {
  return {
    key,
    from,
    to,
    status: "untracked",
    targetMs: 0,
    creditedMs: 0,
    workedMs: 0,
    allowanceMs: 0,
    overrideCreditMs: 0,
    overtimeMs: 0,
    shortfallMs: 0,
    lostMs: 0,
    balanceMs: 0,
    override: null,
    needsReview: false,
  };
}

function addTotals(b: StatsBucketDto, t: DayTotals, withTarget: boolean): void {
  if (withTarget) b.targetMs += t.targetMs;
  b.creditedMs += t.creditedMs;
  b.workedMs += t.workedMs;
  b.allowanceMs += t.allowanceMs;
  b.overrideCreditMs += t.overrideCreditMs;
  b.lostMs += t.lostMs;
  b.shortfallMs += t.shortfallMs;
  b.needsReview ||= t.needsReview;
}

const STATUS_RANK: Record<BucketStatus, number> = {
  untracked: 0,
  future: 1,
  counted: 2,
  open: 3,
};

/** Day buckets as they are; week buckets sum their elapsed, tracked days. */
function buildBuckets(
  days: readonly StatsDayInput[],
  opts: AggregateOptions,
): { buckets: StatsBucketDto[]; counted: Map<string, DayTotals[]> } {
  const buckets: StatsBucketDto[] = [];
  const byKey = new Map<string, StatsBucketDto>();
  const counted = new Map<string, DayTotals[]>();
  for (const input of days) {
    const { date } = input.day;
    const status = dayStatus(input, opts);
    const key = opts.granularity === "day" ? date : weekStartOf(date, opts.weekStartsOn);
    let b = byKey.get(key);
    if (!b) {
      b = emptyBucket(key, date, date);
      byKey.set(key, b);
      buckets.push(b);
    }
    b.to = date;
    if (opts.granularity === "day") {
      b.status = status;
      b.override = input.day.override?.type ?? null;
      if (status === "untracked") continue;
      addTotals(b, input.totals, true);
      if (status === "future") {
        b.creditedMs = 0;
        b.workedMs = 0;
        b.allowanceMs = 0;
        b.overrideCreditMs = 0;
        b.lostMs = 0;
        b.shortfallMs = 0;
      }
    } else {
      // A week is "open" while any of it is still to come; future days add nothing.
      if (status === "future" && b.status === "counted") b.status = "open";
      else if (STATUS_RANK[status] > STATUS_RANK[b.status]) b.status = status;
      if (status === "counted" || status === "open") addTotals(b, input.totals, true);
    }
    if (status === "counted") {
      const list = counted.get(key);
      if (list) list.push(input.totals);
      else counted.set(key, [input.totals]);
    }
  }
  for (const b of buckets) {
    b.balanceMs = b.creditedMs - b.targetMs;
    b.overtimeMs = Math.max(0, b.balanceMs);
    if (opts.granularity === "day" && b.status !== "counted") b.shortfallMs = 0;
  }
  return { buckets, counted };
}

function summaryOf(
  days: readonly StatsDayInput[],
  countedTotals: readonly DayTotals[],
  opts: AggregateOptions,
): StatsSummaryDto {
  const s = summarizeDays(countedTotals);
  let rangeTargetMs = 0;
  let todayOpen = false;
  for (const input of days) {
    const status = dayStatus(input, opts);
    if (status !== "untracked") rangeTargetMs += input.totals.targetMs;
    if (status === "open") todayOpen = true;
  }
  return {
    targetMs: s.targetMs,
    creditedMs: s.creditedMs,
    balanceMs: s.balanceMs,
    lostMs: s.lostMs,
    lostShare: s.targetMs > 0 ? s.lostMs / s.targetMs : null,
    overtimeMs: s.overtimeMs,
    shortfallMs: s.shortfallMs,
    workingDays: s.workingDays,
    daysOnTarget: s.daysOnTarget,
    needsReviewDays: s.needsReviewDays,
    rangeTargetMs,
    todayOpen,
  };
}

function lostByTagOf(counted: readonly StatsDayInput[], now: Instant): TagStatDto[] {
  const byTag = new Map<string, TagStatDto>();
  const get = (tagId: string) => {
    let t = byTag.get(tagId);
    if (!t) {
      t = { tagId, lostMs: 0, count: 0, avgMs: 0, shortfallMs: 0, shortfallDays: 0 };
      byTag.set(tagId, t);
    }
    return t;
  };
  for (const input of counted) {
    for (const a of absenceSpans(input, now)) {
      if (a.lostMs <= 0) continue;
      const t = get(a.tagId ?? UNTAGGED);
      t.lostMs += a.lostMs;
      t.count += 1;
    }
    const { shortfallMs, shortfallTagId } = input.totals;
    if (shortfallMs > 0 && shortfallTagId) {
      const t = get(shortfallTagId);
      t.shortfallMs += shortfallMs;
      t.shortfallDays += 1;
    }
  }
  return [...byTag.values()]
    .map((t) => ({ ...t, avgMs: t.count > 0 ? Math.round(t.lostMs / t.count) : 0 }))
    .sort((a, b) => b.lostMs - a.lostMs || b.shortfallMs - a.shortfallMs);
}

function byWeekdayOf(counted: readonly StatsDayInput[], weekStartsOn: WeekStart) {
  const acc = new Map<number, { days: number; t: number; c: number; l: number; o: number }>();
  for (const { day, totals } of counted) {
    if (totals.targetMs <= 0 && totals.creditedMs <= 0) continue;
    const wd = weekdayOf(day.date);
    const a = acc.get(wd) ?? { days: 0, t: 0, c: 0, l: 0, o: 0 };
    a.days += 1;
    a.t += totals.targetMs;
    a.c += totals.creditedMs;
    a.l += totals.lostMs;
    a.o += totals.overtimeMs;
    acc.set(wd, a);
  }
  const out: WeekdayStatDto[] = [];
  for (let i = 0; i < 7; i++) {
    const weekday = (((weekStartsOn - 1 + i) % 7) + 1) as WeekdayStatDto["weekday"];
    const a = acc.get(weekday);
    if (!a) continue;
    const avg = (v: number) => Math.round(v / a.days);
    out.push({
      weekday,
      days: a.days,
      avgTargetMs: avg(a.t),
      avgCreditedMs: avg(a.c),
      avgLostMs: avg(a.l),
      avgOvertimeMs: avg(a.o),
    });
  }
  return out;
}

function lunchOf(counted: readonly StatsDayInput[], now: Instant): LunchStatDto {
  let eligibleDays = 0;
  let takenDays = 0;
  let lunches = 0;
  let lengthMs = 0;
  let overruns = 0;
  let overrunMs = 0;
  for (const input of counted) {
    const rule = lunchAllowanceOf(input.day);
    if (!rule || input.totals.workedMs <= 0) continue;
    eligibleDays += 1;
    const used = absenceSpans(input, now).filter((a) => a.allowanceId === rule.id && a.limitMs > 0);
    if (used.length > 0) takenDays += 1;
    for (const a of used) {
      lunches += 1;
      lengthMs += a.durationMs;
      if (a.durationMs > a.limitMs) {
        overruns += 1;
        overrunMs += a.durationMs - a.limitMs;
      }
    }
  }
  return {
    eligibleDays,
    takenDays,
    avgLengthMs: lunches > 0 ? Math.round(lengthMs / lunches) : null,
    overruns,
    overrunMs,
  };
}

function timesOf(counted: readonly StatsDayInput[], opts: AggregateOptions): TimesStatDto {
  let days = 0;
  let start = 0;
  let finishDays = 0;
  let finish = 0;
  let expectedDays = 0;
  let expected = 0;
  let lateStarts = 0;
  for (const { day, totals } of counted) {
    if (totals.firstIn === null) continue;
    days += 1;
    const s = clockMinutes(totals.firstIn, day, opts.rolloverHour);
    start += s;
    if (totals.lastOut !== null) {
      finishDays += 1;
      finish += clockMinutes(totals.lastOut, day, opts.rolloverHour);
    }
    if (totals.targetMs > 0) {
      const e = hm(scheduleFor(opts.schedule, day.date).start);
      expectedDays += 1;
      expected += e;
      if (s > e + LATE_GRACE_MIN) lateStarts += 1;
    }
  }
  return {
    days,
    avgStartMin: days > 0 ? Math.round(start / days) : null,
    avgExpectedStartMin: expectedDays > 0 ? Math.round(expected / expectedDays) : null,
    lateStarts,
    avgFinishMin: finishDays > 0 ? Math.round(finish / finishDays) : null,
  };
}

function recordsOf(
  counted: readonly StatsDayInput[],
  balanceMs: number,
  rolloverHour: number,
): RecordsDto {
  const out: RecordsDto = {
    longestDay: null,
    longestStretch: null,
    earliestStart: null,
    totalWorkedMs: 0,
    balanceMs,
  };
  for (const { day, totals } of counted) {
    out.totalWorkedMs += totals.workedMs;
    if (totals.workedMs > 0 && totals.workedMs > (out.longestDay?.creditedMs ?? 0)) {
      out.longestDay = { date: day.date, creditedMs: totals.workedMs };
    }
    for (const s of day.segments) {
      if (s.end === null) continue;
      const ms = s.end - s.start;
      if (ms > (out.longestStretch?.ms ?? 0)) out.longestStretch = { date: day.date, ms };
    }
    if (totals.firstIn !== null) {
      const minutes = clockMinutes(totals.firstIn, day, rolloverHour);
      if (out.earliestStart === null || minutes < out.earliestStart.minutes) {
        out.earliestStart = { date: day.date, minutes };
      }
    }
  }
  return out;
}

/** Everything the Stats page shows for one range. `days` are in date order. */
export function aggregateStats(days: readonly StatsDayInput[], opts: AggregateOptions): Aggregate {
  const counted = days.filter((d) => dayStatus(d, opts) === "counted");
  const countedTotals = counted.map((d) => d.totals);
  const { buckets, counted: countedByBucket } = buildBuckets(days, opts);
  const summary = summaryOf(days, countedTotals, opts);

  const balanceLine: BalancePointDto[] = [];
  let running = 0;
  for (const b of buckets) {
    const list = countedByBucket.get(b.key);
    if (!list) continue;
    for (const t of list) running += t.balanceMs;
    balanceLine.push({ key: b.key, balanceMs: running });
  }

  return {
    summary,
    buckets,
    balanceLine,
    lostByTag: lostByTagOf(counted, opts.now),
    byWeekday: byWeekdayOf(counted, opts.weekStartsOn),
    lunch: lunchOf(counted, opts.now),
    times: timesOf(counted, opts),
    records: recordsOf(counted, summary.balanceMs, opts.rolloverHour),
  };
}

/**
 * Use count and lost time per tag over every tracked day up to today
 * (today included while it runs): absences carrying the tag plus days
 * whose shortfall it explains.
 */
export function tagUsage(
  days: readonly StatsDayInput[],
  opts: Pick<AggregateOptions, "today" | "trackingSince" | "now">,
): TagUsageDto[] {
  const byTag = new Map<string, TagUsageDto>();
  const get = (tagId: string) => {
    let u = byTag.get(tagId);
    if (!u) {
      u = { tagId, uses: 0, lostMs: 0, shortfallMs: 0 };
      byTag.set(tagId, u);
    }
    return u;
  };
  for (const input of days) {
    const status = dayStatus(input, opts);
    if (status !== "counted" && status !== "open") continue;
    for (const a of absenceSpans(input, opts.now)) {
      if (!a.tagId) continue;
      const u = get(a.tagId);
      u.uses += 1;
      u.lostMs += a.lostMs;
    }
    const { shortfallMs, shortfallTagId } = input.totals;
    if (shortfallMs > 0 && shortfallTagId) {
      const u = get(shortfallTagId);
      u.uses += 1;
      u.shortfallMs += shortfallMs;
    }
  }
  return [...byTag.values()];
}

/** Every date in [from, to] in chunks of at most `size` days (loadDays' limit). */
export function chunkDates(
  from: LocalDate,
  to: LocalDate,
  size: number,
): { from: LocalDate; to: LocalDate }[] {
  const out: { from: LocalDate; to: LocalDate }[] = [];
  for (let start = from; start <= to; start = addDays(start, size)) {
    const end = addDays(start, size - 1);
    out.push({ from: start, to: end < to ? end : to });
  }
  return out;
}
