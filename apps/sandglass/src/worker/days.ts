/**
 * Reading work days (used by every feature): loads a
 * date range in a fixed number of queries, fills dates without punches
 * from the schedule (and any override), and maps rows onto the pure domain
 * (src/shared/domain) for the arithmetic. Writes to segments and absences
 * belong to the features (punches: now; edits: timesheet_history); the one
 * shared write is `ensureWorkDay`, which snapshots the target and the
 * allowances when a day is first created, so later schedule changes never
 * rewrite history.
 */

import { datesBetween } from "@workspace/dates";
import { and, asc, between, eq } from "drizzle-orm";
import type { AbsenceDto, SegmentDto, WorkDayDto } from "../shared/api";
import {
  type AllowanceRule,
  allowanceRuleList,
  allowancesForDate,
  computeDay,
  type DayOverride,
  type DayTotals,
  emptyWorkDay,
  type Instant,
  type LocalDate,
  scheduledTargetMinutes,
  type WorkDay,
  workDayWindow,
} from "../shared/domain";
import type { Database } from "./db/client";
import {
  type AbsenceRow,
  absences,
  type DayOverrideRow,
  dayOverrides,
  type SegmentRow,
  segments,
  type WorkDayRow,
  workDays,
} from "./db/schema";
import { newId } from "./lib/ids";
import { activeAllowances, type SettingsContext, toAllowanceRule } from "./settings";

/** The longest range one request may load (a little over a year). */
export const MAX_RANGE_DAYS = 400;

/** One date with its rows (null/empty when nothing was punched) and its domain view. */
export interface DayRecord {
  date: LocalDate;
  row: WorkDayRow | null;
  segments: SegmentRow[];
  absences: AbsenceRow[];
  override: DayOverrideRow | null;
  day: WorkDay;
}

export function toDayOverride(row: DayOverrideRow | null): DayOverride | null {
  if (!row) return null;
  return {
    type: row.type,
    targetMinutes: row.targetMinutes,
    creditedMinutes: row.creditedMinutes,
    note: row.note,
  };
}

function toWorkDayDomain(
  row: WorkDayRow,
  segs: readonly SegmentRow[],
  abs: readonly AbsenceRow[],
  override: DayOverrideRow | null,
): WorkDay {
  return {
    date: row.date,
    timeZone: row.timeZone,
    targetMinutes: row.targetMinutes,
    allowances: allowanceRuleList(row.allowances),
    segments: segs.map((s) => ({
      id: s.id,
      start: s.startAt,
      end: s.endAt,
      needsReview: s.needsReview,
    })),
    absences: abs.map((a) => ({
      id: a.id,
      start: a.startAt,
      end: a.endAt,
      kind: a.kind,
      tagId: a.tagId,
      allowanceId: a.allowanceId,
    })),
    override: toDayOverride(override),
    closedAt: row.closedAt,
    shortfallTagId: row.shortfallTagId,
  };
}

/**
 * Every date in [from, to] (inclusive), oldest first. Dates without a work
 * day get the scheduled target, today's allowances and any override.
 */
export async function loadDays(
  db: Database,
  ctx: SettingsContext,
  from: LocalDate,
  to: LocalDate,
): Promise<DayRecord[]> {
  const { userId } = ctx;
  const inRange = and(eq(workDays.userId, userId), between(workDays.date, from, to));
  const [dayRows, segRows, absRows, overrideRows, allowanceRows] = await Promise.all([
    db.select().from(workDays).where(inRange).all(),
    db
      .select({ s: segments, date: workDays.date })
      .from(segments)
      .innerJoin(workDays, eq(segments.workDayId, workDays.id))
      .where(and(eq(segments.userId, userId), inRange))
      .orderBy(asc(segments.startAt))
      .all(),
    db
      .select({ a: absences, date: workDays.date })
      .from(absences)
      .innerJoin(workDays, eq(absences.workDayId, workDays.id))
      .where(and(eq(absences.userId, userId), inRange))
      .orderBy(asc(absences.startAt))
      .all(),
    db
      .select()
      .from(dayOverrides)
      .where(and(eq(dayOverrides.userId, userId), between(dayOverrides.date, from, to)))
      .all(),
    activeAllowances(db, userId),
  ]);
  const rules = allowanceRows.map(toAllowanceRule);
  const byDate = new Map(dayRows.map((r) => [r.date, r]));
  const overrides = new Map(overrideRows.map((o) => [o.date, o]));
  const segsByDate = groupBy(
    segRows,
    (r) => r.date,
    (r) => r.s,
  );
  const absByDate = groupBy(
    absRows,
    (r) => r.date,
    (r) => r.a,
  );

  return datesBetween(from, to).map((date) => {
    const row = byDate.get(date) ?? null;
    const override = overrides.get(date) ?? null;
    const segs = segsByDate.get(date) ?? [];
    const abs = absByDate.get(date) ?? [];
    const day = row
      ? toWorkDayDomain(row, segs, abs, override)
      : plannedDay(ctx, date, rules, toDayOverride(override));
    return { date, row, segments: segs, absences: abs, override, day };
  });
}

/** One date (see loadDays). */
export async function loadDay(
  db: Database,
  ctx: SettingsContext,
  date: LocalDate,
): Promise<DayRecord> {
  const [record] = await loadDays(db, ctx, date, date);
  if (!record) throw new Error(`loadDays returned nothing for ${date}`);
  return record;
}

/** A date without punches: what it would be if the day were created now. */
function plannedDay(
  ctx: SettingsContext,
  date: LocalDate,
  rules: readonly AllowanceRule[],
  override: DayOverride | null,
): WorkDay {
  return {
    ...emptyWorkDay(date, ctx.timeZone, scheduledTargetMinutes(ctx.schedule, date), override),
    allowances: allowancesForDate(rules, date),
  };
}

function groupBy<T, V>(items: readonly T[], key: (t: T) => string, value: (t: T) => V) {
  const out = new Map<string, V[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(value(item));
    else out.set(k, [value(item)]);
  }
  return out;
}

/** The [start, end) window of a record's work day, in the day's own zone. */
export function windowOf(record: Pick<DayRecord, "day">, ctx: SettingsContext) {
  return workDayWindow(record.day.date, record.day.timeZone, ctx.rolloverHour);
}

export function computeRecord(record: DayRecord, ctx: SettingsContext, now: Instant): DayTotals {
  return computeDay(record.day, {
    now,
    dayEnd: windowOf(record, ctx).end,
    maxSessionMinutes: ctx.maxSessionMinutes,
  });
}

export function toSegmentDto(row: SegmentRow): SegmentDto {
  return {
    id: row.id,
    start: row.startAt,
    end: row.endAt,
    startZone: row.startZone,
    endZone: row.endZone,
    source: row.source,
    edited: row.edited,
    originalStart: row.originalStartAt,
    originalEnd: row.originalEndAt,
    needsReview: row.needsReview,
  };
}

export function toAbsenceDto(row: AbsenceRow): AbsenceDto {
  return {
    id: row.id,
    kind: row.kind,
    start: row.startAt,
    end: row.endAt,
    tagId: row.tagId,
    note: row.note,
    allowanceId: row.allowanceId,
    source: row.source,
    edited: row.edited,
    originalStart: row.originalStartAt,
    originalEnd: row.originalEndAt,
  };
}

export function toWorkDayDto(record: DayRecord, ctx: SettingsContext, now: Instant): WorkDayDto {
  const { day, row } = record;
  return {
    date: day.date,
    exists: row !== null,
    timeZone: day.timeZone,
    targetMinutes: day.targetMinutes,
    allowances: [...day.allowances],
    segments: record.segments.map(toSegmentDto),
    absences: record.absences.map(toAbsenceDto),
    override: day.override,
    closedAt: day.closedAt,
    shortfallTagId: day.shortfallTagId,
    shortfallNote: row?.shortfallNote ?? null,
    manual: row?.manual ?? false,
    edited: record.segments.some((s) => s.edited) || record.absences.some((a) => a.edited),
    window: windowOf(record, ctx),
    totals: computeRecord(record, ctx, now),
    computedAt: now,
  };
}

/**
 * The work day row for `date`, created on first use with the scheduled
 * target and the allowances that apply that weekday (snapshots), in
 * `timeZone` (the zone of the punch that creates it).
 */
export async function ensureWorkDay(
  db: Database,
  ctx: SettingsContext,
  date: LocalDate,
  timeZone: string,
  options: { manual?: boolean } = {},
): Promise<WorkDayRow> {
  const where = and(eq(workDays.userId, ctx.userId), eq(workDays.date, date));
  const existing = await db.select().from(workDays).where(where).get();
  if (existing) return existing;
  const rules = (await activeAllowances(db, ctx.userId)).map(toAllowanceRule);
  const now = Date.now();
  await db
    .insert(workDays)
    .values({
      id: newId(),
      userId: ctx.userId,
      date,
      timeZone,
      targetMinutes: scheduledTargetMinutes(ctx.schedule, date),
      allowances: JSON.stringify(allowancesForDate(rules, date)),
      closedAt: null,
      shortfallTagId: null,
      shortfallNote: null,
      manual: options.manual ?? false,
      celebratedAt: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();
  const row = await db.select().from(workDays).where(where).get();
  if (!row) throw new Error(`Couldn't create work day ${date}`);
  return row;
}
