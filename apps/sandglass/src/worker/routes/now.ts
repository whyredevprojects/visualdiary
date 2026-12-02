/**
 * Now screen and punches.
 *
 * Mounted at /api/now (nowRoutes) and /api/punch (punchRoutes) in app.ts:
 *
 *   GET    /now                         today, the week, days needing review, lunch
 *   PATCH  /now/absences/:id            tag and note of an absence (the step-out sheet)
 *   PATCH  /now/days/:date/shortfall    "Left early: appointment"
 *   POST   /punch                       clock_in | lunch | step_out | back | done
 *   POST   /punch/undo                  reverses a punch (Undo toast)
 *   POST   /punch/resolve-review        sets the end of a forgotten clock-out
 *
 * Punches are idempotent: every one carries a client id, and punch_log
 * (PK user_id + client_id) stores what it changed (`effect`). A retry
 * returns the stored result; Undo replays the effect backwards. Each punch
 * is one D1 batch (a transaction), with the punch_log insert first so a
 * concurrent duplicate fails as a whole and is answered as a replay.
 *
 * Rules (concept §2): the work day is the punch's local date with the
 * 04:00 rollover; times in the future, overlaps and end-before-start are
 * refused; a punch arriving more than 10 minutes late, or backdated with
 * "started earlier", carries the edited mark. An open segment or absence
 * left on an earlier, rolled-over day (at most one of each per user, by a
 * partial unique index) is tidied up before a punch that needs the slot:
 * an absence is dropped and its tag moves to that day's shortfall (as
 * computeDay already counts it); a forgotten clock-out is closed at the
 * moment its countdown hit zero (what computeDay counted provisionally),
 * marked `review`/edited and `needs_review` (the day keeps asking until the
 * user confirms or changes the end), and the result says so.
 */

import { badRequest, conflict, HttpError, notFound } from "@workspace/accounts/server";
import { addDays, weekStartOf } from "@workspace/dates";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { Hono } from "hono";
import type { AbsenceDto, WorkDayDto } from "../../shared/api/common";
import type {
  LunchAvailabilityDto,
  NowDto,
  PunchLogAction,
  PunchNotice,
  PunchResultDto,
  ReviewDto,
} from "../../shared/api/now";
import {
  availableAllowance,
  checkInterval,
  INTERVAL_PROBLEM_MESSAGES,
  type Instant,
  type IntervalProblem,
  isFuture,
  isLatePunch,
  type LocalDate,
  lunchAllowanceOf,
  MINUTE,
  reviewEndOptions,
  scheduledEndAt,
  type TimeInterval,
  workDateOf,
} from "../../shared/domain";
import { localDate } from "../../shared/schemas/common";
import {
  absenceNoteSchema,
  type PunchInput,
  punchSchema,
  resolveReviewSchema,
  shortfallSchema,
  undoPunchSchema,
} from "../../shared/schemas/now";
import { userContext } from "../context";
import {
  computeRecord,
  type DayRecord,
  ensureWorkDay,
  loadDay,
  loadDays,
  toAbsenceDto,
  toWorkDayDto,
  windowOf,
} from "../days";
import type { Database } from "../db/client";
import {
  type AbsenceRow,
  absences,
  type PunchLogRow,
  punchLog,
  type RowSource,
  type SegmentRow,
  type SettingsRow,
  segments,
  tags,
  workDays,
} from "../db/schema";
import type { AppEnv } from "../env";
import { isUniqueViolation } from "../lib/db-errors";
import { newId } from "../lib/ids";
import { parseBody, parseValue } from "../lib/validation";
import { requireUser } from "../middleware";
import type { SettingsContext } from "../settings";

/**
 * How long after a punch was received it can still be undone. The toast
 * shows Undo for 10 s once the response is back; the extra time covers a
 * slow network and a tap in the last second.
 */
export const UNDO_WINDOW_MS = 30_000;

/* ── Effects (what a punch changed, for replay and undo) ──────────────── */

type SegmentSnapshot = Pick<
  SegmentRow,
  | "id"
  | "endAt"
  | "endZone"
  | "source"
  | "edited"
  | "originalStartAt"
  | "originalEndAt"
  | "needsReview"
>;
type AbsenceSnapshot = Pick<
  AbsenceRow,
  "id" | "endAt" | "source" | "edited" | "originalStartAt" | "originalEndAt"
>;
interface DaySnapshot {
  id: string;
  closedAt: Instant | null;
  shortfallTagId: string | null;
  shortfallNote: string | null;
}

/** Stored as JSON in punch_log.effect. */
export interface PunchEffect {
  v: 1;
  date: LocalDate;
  at: Instant;
  absenceId: string | null;
  notices: PunchNotice[];
  created: { segments: string[]; absences: string[] };
  /** Rows as they were before the punch changed them. */
  restore: { segments: SegmentSnapshot[]; absences: AbsenceSnapshot[]; days: DaySnapshot[] };
  /** Rows the punch deleted, in full. */
  deleted: { absences: AbsenceRow[] };
}

function parseEffect(json: string): PunchEffect {
  const effect = JSON.parse(json) as PunchEffect;
  if (effect.v !== 1) throw new Error("Unknown punch effect version");
  return effect;
}

const segmentSnapshot = (s: SegmentRow): SegmentSnapshot => ({
  id: s.id,
  endAt: s.endAt,
  endZone: s.endZone,
  source: s.source,
  edited: s.edited,
  originalStartAt: s.originalStartAt,
  originalEndAt: s.originalEndAt,
  needsReview: s.needsReview,
});

const absenceSnapshot = (a: AbsenceRow): AbsenceSnapshot => ({
  id: a.id,
  endAt: a.endAt,
  source: a.source,
  edited: a.edited,
  originalStartAt: a.originalStartAt,
  originalEndAt: a.originalEndAt,
});

/* ── Errors ───────────────────────────────────────────────────────────── */

const invalidState = (message: string) => new HttpError(409, "invalid_state", message);

function intervalError(problem: IntervalProblem, field = "at"): HttpError {
  return badRequest(INTERVAL_PROBLEM_MESSAGES[problem], { [field]: problem });
}

/* ── A punch being planned ────────────────────────────────────────────── */

type Batch = BatchItem<"sqlite">[];

function runBatch(db: Database, ops: Batch): Promise<unknown> {
  const [first, ...rest] = ops;
  if (!first) return Promise.resolve();
  return db.batch([first, ...rest]);
}

/**
 * The rows of one day as plain intervals, kept up to date as a punch is
 * planned, so each new or changed interval is checked against the rest.
 */
class DayIntervals {
  private readonly items = new Map<string, TimeInterval>();

  constructor(record: DayRecord) {
    for (const s of record.segments)
      this.items.set(s.id, { id: s.id, start: s.startAt, end: s.endAt });
    for (const a of record.absences)
      this.items.set(a.id, { id: a.id, start: a.startAt, end: a.endAt });
  }

  /** Validates `interval` against the others and records it. */
  put(interval: TimeInterval, now: Instant): void {
    const others = [...this.items.values()].filter((i) => i.id !== interval.id);
    const problem = checkInterval(interval, others, now);
    if (problem) throw intervalError(problem);
    this.items.set(interval.id, interval);
  }

  remove(id: string): void {
    this.items.delete(id);
  }

  /** The latest end among closed rows (where the day stopped). */
  lastEnd(): Instant | null {
    let last: Instant | null = null;
    for (const i of this.items.values()) {
      if (i.end !== null && (last === null || i.end > last)) last = i.end;
    }
    return last;
  }
}

interface PunchPlan {
  db: Database;
  ctx: SettingsContext;
  userId: string;
  now: Instant;
  ops: Batch;
  effect: PunchEffect;
}

function newPlan(
  db: Database,
  ctx: SettingsContext,
  date: LocalDate,
  at: Instant,
  now: Instant,
): PunchPlan {
  return {
    db,
    ctx,
    userId: ctx.userId,
    now,
    ops: [],
    effect: {
      v: 1,
      date,
      at,
      absenceId: null,
      notices: [],
      created: { segments: [], absences: [] },
      restore: { segments: [], absences: [], days: [] },
      deleted: { absences: [] },
    },
  };
}

function rememberDay(plan: PunchPlan, day: DaySnapshot): void {
  if (!plan.effect.restore.days.some((d) => d.id === day.id)) plan.effect.restore.days.push(day);
}

function daySnapshotOf(row: {
  id: string;
  closedAt: Instant | null;
  shortfallTagId: string | null;
  shortfallNote: string | null;
}): DaySnapshot {
  return {
    id: row.id,
    closedAt: row.closedAt,
    shortfallTagId: row.shortfallTagId,
    shortfallNote: row.shortfallNote,
  };
}

function setDay(
  plan: PunchPlan,
  before: DaySnapshot,
  changes: Partial<Omit<DaySnapshot, "id">>,
): void {
  rememberDay(plan, before);
  plan.ops.push(
    plan.db
      .update(workDays)
      .set({ ...changes, updatedAt: plan.now })
      .where(and(eq(workDays.id, before.id), eq(workDays.userId, plan.userId))),
  );
}

/** How a punch's rows are marked: backdated, late or a plain punch. */
interface Marking {
  source: RowSource;
  edited: boolean;
}

function markingOf(input: Pick<PunchInput, "at" | "backdated">, receivedAt: Instant): Marking {
  if (input.backdated) return { source: "backdated", edited: true };
  if (isLatePunch(input.at, receivedAt)) return { source: "late", edited: true };
  return { source: "punch", edited: false };
}

function closeSegment(
  plan: PunchPlan,
  seg: SegmentRow,
  end: Instant,
  zone: string,
  marking: Partial<Pick<SegmentRow, "source" | "edited" | "originalStartAt" | "needsReview">>,
): void {
  plan.effect.restore.segments.push(segmentSnapshot(seg));
  plan.ops.push(
    plan.db
      .update(segments)
      .set({ endAt: end, endZone: zone, ...marking, updatedAt: plan.now })
      .where(and(eq(segments.id, seg.id), eq(segments.userId, plan.userId))),
  );
}

function closeAbsence(plan: PunchPlan, abs: AbsenceRow, end: Instant, edited: boolean): void {
  plan.effect.restore.absences.push(absenceSnapshot(abs));
  plan.ops.push(
    plan.db
      .update(absences)
      .set({ endAt: end, ...(edited ? { edited: true } : {}), updatedAt: plan.now })
      .where(and(eq(absences.id, abs.id), eq(absences.userId, plan.userId))),
  );
}

function deleteAbsence(plan: PunchPlan, abs: AbsenceRow): void {
  plan.effect.deleted.absences.push(abs);
  plan.ops.push(
    plan.db.delete(absences).where(and(eq(absences.id, abs.id), eq(absences.userId, plan.userId))),
  );
}

function openSegment(
  plan: PunchPlan,
  workDayId: string,
  start: Instant,
  zone: string,
  marking: Marking,
  receivedAt: Instant,
): string {
  const id = newId();
  plan.effect.created.segments.push(id);
  plan.ops.push(
    plan.db.insert(segments).values({
      id,
      userId: plan.userId,
      workDayId,
      startAt: start,
      endAt: null,
      startZone: zone,
      endZone: null,
      source: marking.source,
      edited: marking.edited,
      // A backdated start keeps the moment the button was really pressed.
      originalStartAt: marking.source === "backdated" ? receivedAt : null,
      originalEndAt: null,
      createdAt: plan.now,
      updatedAt: plan.now,
    }),
  );
  return id;
}

function openAbsence(
  plan: PunchPlan,
  values: Pick<AbsenceRow, "workDayId" | "kind" | "startAt" | "endAt" | "tagId" | "note"> & {
    allowanceId: string | null;
  },
  marking: Marking,
): string {
  const id = newId();
  plan.effect.created.absences.push(id);
  plan.ops.push(
    plan.db.insert(absences).values({
      id,
      userId: plan.userId,
      ...values,
      source: marking.source,
      edited: marking.edited,
      originalStartAt: null,
      originalEndAt: null,
      createdAt: plan.now,
      updatedAt: plan.now,
    }),
  );
  return id;
}

/* ── Lookups ──────────────────────────────────────────────────────────── */

async function findLog(db: Database, userId: string, clientId: string) {
  return db
    .select()
    .from(punchLog)
    .where(and(eq(punchLog.userId, userId), eq(punchLog.clientId, clientId)))
    .get();
}

/** The user's open segment (at most one) with its work date. */
async function openSegmentOf(db: Database, userId: string) {
  return db
    .select({ seg: segments, date: workDays.date })
    .from(segments)
    .innerJoin(workDays, eq(segments.workDayId, workDays.id))
    .where(and(eq(segments.userId, userId), isNull(segments.endAt)))
    .get();
}

/** The user's open absence (at most one) with its work date. */
async function openAbsenceOf(db: Database, userId: string) {
  return db
    .select({ abs: absences, date: workDays.date })
    .from(absences)
    .innerJoin(workDays, eq(absences.workDayId, workDays.id))
    .where(and(eq(absences.userId, userId), isNull(absences.endAt)))
    .get();
}

async function assertTag(db: Database, userId: string, tagId: string | null | undefined) {
  if (!tagId) return;
  const tag = await db
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.id, tagId), eq(tags.userId, userId)))
    .get();
  if (!tag) throw badRequest("Unknown tag", { tagId: "unknown" });
}

async function lunchTagId(db: Database, userId: string): Promise<string | null> {
  const tag = await db
    .select({ id: tags.id })
    .from(tags)
    .where(and(eq(tags.userId, userId), eq(tags.builtin, "lunch")))
    .get();
  return tag?.id ?? null;
}

/* ── GET /now ─────────────────────────────────────────────────────────── */

export function lunchAvailability(record: DayRecord): LunchAvailabilityDto {
  const rule = lunchAllowanceOf(record.day);
  if (!rule)
    return { applies: false, available: false, allowanceId: null, minutes: 0, tagId: null };
  return {
    applies: true,
    available: availableAllowance(record.day, rule.id) !== null,
    allowanceId: rule.id,
    minutes: rule.minutes,
    tagId: rule.tagId,
  };
}

/** The segment whose end a review settles: the open one, or one closed automatically at zero. */
function reviewSegmentOf(record: DayRecord): SegmentRow | undefined {
  return (
    record.segments.find((s) => s.endAt === null) ?? record.segments.find((s) => s.needsReview)
  );
}

/** Work dates (oldest first) with a segment closed automatically and not yet confirmed. */
async function autoClosedDates(db: Database, userId: string): Promise<LocalDate[]> {
  const rows = await db
    .selectDistinct({ date: workDays.date })
    .from(segments)
    .innerJoin(workDays, eq(segments.workDayId, workDays.id))
    .where(and(eq(segments.userId, userId), eq(segments.needsReview, true)))
    .orderBy(asc(workDays.date))
    .limit(14)
    .all();
  return rows.map((r) => r.date);
}

function reviewOf(
  record: DayRecord,
  ctx: SettingsContext,
  row: SettingsRow,
  now: Instant,
): ReviewDto | null {
  const totals = computeRecord(record, ctx, now);
  if (!totals.needsReview) return null;
  const open = reviewSegmentOf(record);
  if (!open) return null;
  const day = toWorkDayDto(record, ctx, now);
  const lastSeen = row.lastActiveAt;
  return {
    day,
    segmentId: open.id,
    segmentStart: open.startAt,
    options: reviewEndOptions({
      segmentStart: open.startAt,
      zeroAt: totals.zeroAt,
      scheduledEnd: scheduledEndAt(
        ctx.schedule,
        record.date,
        record.day.timeZone,
        Math.round(totals.targetMs / MINUTE),
        ctx.rolloverHour,
      ),
      // Only a visit during that work day says when the user was still there.
      lastSeenAt: lastSeen !== null && lastSeen < day.window.end ? lastSeen : null,
      now,
    }),
  };
}

export async function buildNow(
  db: Database,
  ctx: SettingsContext,
  row: SettingsRow,
  now: Instant,
): Promise<NowDto> {
  const today = workDateOf(now, ctx.timeZone, ctx.rolloverHour);
  const from = weekStartOf(today, row.weekStartsOn);
  const to = addDays(from, 6);
  const [records, open, autoClosed] = await Promise.all([
    loadDays(db, ctx, from, to),
    openSegmentOf(db, ctx.userId),
    autoClosedDates(db, ctx.userId),
  ]);
  const todayRecord = records.find((r) => r.date === today);
  if (!todayRecord) throw new Error("Today is missing from its week");

  const reviews: ReviewDto[] = [];
  const reviewDates = [...new Set([...autoClosed, ...(open ? [open.date] : [])])].sort();
  for (const date of reviewDates) {
    const record = records.find((r) => r.date === date) ?? (await loadDay(db, ctx, date));
    const review = reviewOf(record, ctx, row, now);
    if (review) reviews.push(review);
  }

  return {
    today,
    week: records.map((r) => toWorkDayDto(r, ctx, now)),
    reviews,
    lunch: lunchAvailability(todayRecord),
    serverNow: now,
  };
}

/* ── POST /punch ──────────────────────────────────────────────────────── */

interface Applied {
  log: PunchLogRow;
  replayed: boolean;
}

/**
 * Inserts the punch_log row with the planned writes in one batch. A
 * concurrent request with the same client id loses on the primary key and
 * gets the winner's stored result.
 */
async function commit(
  plan: PunchPlan,
  clientId: string,
  action: PunchLogAction,
  deviceAt: Instant,
): Promise<Applied> {
  const log: PunchLogRow = {
    userId: plan.userId,
    clientId,
    action,
    deviceAt,
    receivedAt: plan.now,
    workDate: plan.effect.date,
    effect: JSON.stringify(plan.effect),
    undoneAt: null,
  };
  try {
    await runBatch(plan.db, [plan.db.insert(punchLog).values(log), ...plan.ops]);
    return { log, replayed: false };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const existing = await findLog(plan.db, plan.userId, clientId);
    if (existing) return { log: existing, replayed: true };
    throw conflict("That punch clashes with another one still open. Reload and try again.");
  }
}

async function resultOf(
  db: Database,
  ctx: SettingsContext,
  row: SettingsRow,
  applied: Applied,
): Promise<PunchResultDto> {
  const { log } = applied;
  if (log.action === "undo") throw new Error("Undo is not logged as a punch");
  const effect = parseEffect(log.effect);
  return {
    clientId: log.clientId,
    action: log.action,
    date: effect.date,
    at: effect.at,
    absenceId: effect.absenceId,
    notices: effect.notices,
    replayed: applied.replayed,
    undone: log.undoneAt !== null,
    now: await buildNow(db, ctx, row, Date.now()),
  };
}

/**
 * Tidies the one open segment / open absence a user may have, when it sits
 * on another, rolled-over day and this punch needs the slot.
 */
async function tidyEarlierDays(
  plan: PunchPlan,
  date: LocalDate,
  options: { segment: boolean; absence: boolean },
): Promise<void> {
  const { db, ctx, userId, now } = plan;
  if (options.absence) {
    const open = await openAbsenceOf(db, userId);
    if (open && open.date !== date) {
      const record = await loadDay(db, ctx, open.date);
      if (record.row && now >= windowOf(record, ctx).end) {
        // Stepped out and never came back: the day ended at the step-out.
        const before = daySnapshotOf(record.row);
        deleteAbsence(plan, open.abs);
        setDay(plan, before, {
          shortfallTagId: before.shortfallTagId ?? open.abs.tagId,
          shortfallNote: before.shortfallNote ?? open.abs.note,
        });
      }
    }
  }
  if (options.segment) {
    const open = await openSegmentOf(db, userId);
    if (open && open.date !== date) {
      const record = await loadDay(db, ctx, open.date);
      const totals = computeRecord(record, ctx, now);
      if (totals.needsReview && record.row) {
        // Counted provisionally up to the moment it hit zero; keep exactly
        // that, still flagged for review until the user confirms the end.
        const end = Math.max(open.seg.startAt, totals.lastOut ?? open.seg.startAt);
        closeSegment(plan, open.seg, end, record.day.timeZone, {
          source: "review",
          edited: true,
          needsReview: true,
          originalStartAt: open.seg.originalStartAt ?? open.seg.startAt,
        });
        const before = daySnapshotOf(record.row);
        if (before.closedAt === null) setDay(plan, before, { closedAt: end });
        plan.effect.notices.push({ kind: "review_closed", date: open.date, at: end });
      }
    }
  }
}

async function punch(
  db: Database,
  ctx: SettingsContext,
  row: SettingsRow,
  input: ReturnType<typeof punchSchema.parse>,
): Promise<PunchResultDto> {
  const existing = await findLog(db, ctx.userId, input.clientId);
  if (existing) return resultOf(db, ctx, row, { log: existing, replayed: true });

  const now = Date.now();
  if (isFuture(input.at, now)) throw intervalError("future");
  await assertTag(db, ctx.userId, input.tagId);

  const zone = ctx.timeZone;
  const date = workDateOf(input.at, zone, ctx.rolloverHour);
  const marking = markingOf(input, now);
  const plan = newPlan(db, ctx, date, input.at, now);
  if (marking.edited) plan.effect.notices.push({ kind: "edited" });

  let record = await loadDay(db, ctx, date);
  const startsWork =
    input.action === "clock_in" ||
    (input.action === "back" && !record.absences.some((a) => a.endAt === null));
  if (startsWork && !record.row) {
    await ensureWorkDay(db, ctx, date, zone);
    record = await loadDay(db, ctx, date);
  }
  await tidyEarlierDays(plan, date, {
    segment: input.action === "clock_in" || input.action === "back",
    absence: input.action === "lunch" || input.action === "step_out",
  });

  const dayRow = record.row;
  const openSeg = record.segments.find((s) => s.endAt === null) ?? null;
  const openAbs = record.absences.find((a) => a.endAt === null) ?? null;
  const intervals = new DayIntervals(record);
  const at = input.at;
  const segMarking = marking.edited ? { edited: true } : {};

  switch (input.action) {
    case "clock_in":
    case "back": {
      if (!dayRow) throw new Error("Work day was not created");
      if (openSeg) throw invalidState("You're already clocked in.");
      if (openAbs) {
        // Back to work: the absence ends where the new segment starts.
        intervals.put({ id: openAbs.id, start: openAbs.startAt, end: at }, now);
        closeAbsence(plan, openAbs, at, marking.edited);
      } else {
        const lastEnd = intervals.lastEnd();
        if (lastEnd !== null && at > lastEnd) {
          // Clocking in again after "Done": the gap becomes an absence to tag.
          const gap = { id: `gap:${input.clientId}`, start: lastEnd, end: at };
          intervals.put(gap, now);
          const gapId = openAbsence(
            plan,
            {
              workDayId: dayRow.id,
              kind: "gap",
              startAt: lastEnd,
              endAt: at,
              tagId: null,
              note: null,
              allowanceId: null,
            },
            marking,
          );
          plan.effect.absenceId = gapId;
          plan.effect.notices.push({ kind: "gap_created", absenceId: gapId });
        }
      }
      intervals.put({ id: `seg:${input.clientId}`, start: at, end: null }, now);
      if (dayRow.closedAt !== null) setDay(plan, daySnapshotOf(dayRow), { closedAt: null });
      openSegment(plan, dayRow.id, at, zone, marking, now);
      break;
    }

    case "lunch":
    case "step_out": {
      if (!dayRow || !openSeg) throw invalidState("You're not clocked in.");
      if (openAbs) throw invalidState("You're already away.");
      intervals.put({ id: openSeg.id, start: openSeg.startAt, end: at }, now);
      intervals.put({ id: `abs:${input.clientId}`, start: at, end: null }, now);
      closeSegment(plan, openSeg, at, zone, segMarking);
      let tagId = input.tagId ?? null;
      let allowanceId: string | null = null;
      if (input.action === "lunch") {
        const rule = lunchAllowanceOf(record.day);
        if (rule && availableAllowance(record.day, rule.id)) allowanceId = rule.id;
        else plan.effect.notices.push({ kind: "lunch_unpaid" });
        tagId = rule?.tagId ?? (await lunchTagId(db, ctx.userId));
      }
      plan.effect.absenceId = openAbsence(
        plan,
        {
          workDayId: dayRow.id,
          kind: input.action === "lunch" ? "lunch" : "away",
          startAt: at,
          endAt: null,
          tagId,
          note: input.note || null,
          allowanceId,
        },
        marking,
      );
      break;
    }

    case "done": {
      if (!dayRow) throw invalidState("You're not clocked in.");
      const before = daySnapshotOf(dayRow);
      if (openSeg) {
        intervals.put({ id: openSeg.id, start: openSeg.startAt, end: at }, now);
        closeSegment(plan, openSeg, at, zone, segMarking);
        setDay(plan, before, { closedAt: at });
      } else if (openAbs) {
        // Done while away: the day ended when you left; the absence's tag
        // explains the shortfall instead.
        deleteAbsence(plan, openAbs);
        setDay(plan, before, {
          closedAt: openAbs.startAt,
          shortfallTagId: before.shortfallTagId ?? openAbs.tagId,
          shortfallNote: before.shortfallNote ?? openAbs.note,
        });
      } else {
        throw invalidState("You're not clocked in.");
      }
      break;
    }
  }

  const applied = await commit(plan, input.clientId, input.action, input.at);
  // reminder_state.next_at is recomputed after the response by the
  // refreshRemindersAfterWrite middleware (app.ts).
  return resultOf(db, ctx, row, applied);
}

/* ── POST /punch/resolve-review ───────────────────────────────────────── */

async function resolveReview(
  db: Database,
  ctx: SettingsContext,
  row: SettingsRow,
  input: ReturnType<typeof resolveReviewSchema.parse>,
): Promise<PunchResultDto> {
  const existing = await findLog(db, ctx.userId, input.clientId);
  if (existing) return resultOf(db, ctx, row, { log: existing, replayed: true });

  const now = Date.now();
  const record = await loadDay(db, ctx, input.date);
  const open = reviewSegmentOf(record);
  if (!record.row || !open) throw invalidState("That day has no open clock-in to resolve.");
  if (!computeRecord(record, ctx, now).needsReview) {
    throw invalidState("That day doesn't need a look yet.");
  }
  if (input.end > windowOf(record, ctx).end) {
    throw badRequest("A stretch has to end before the day rolls over.", {
      end: "After the rollover",
    });
  }
  const intervals = new DayIntervals(record);
  try {
    intervals.put({ id: open.id, start: open.startAt, end: input.end }, now);
  } catch (error) {
    if (error instanceof HttpError && error.fields?.at) {
      throw badRequest(error.message, { end: error.fields.at });
    }
    throw error;
  }
  const plan = newPlan(db, ctx, input.date, input.end, now);
  closeSegment(plan, open, input.end, record.day.timeZone, {
    source: "review",
    edited: true,
    needsReview: false,
    originalStartAt: open.originalStartAt ?? open.startAt,
  });
  const before = daySnapshotOf(record.row);
  // An automatic close also closed the day at that moment: move it along.
  if (before.closedAt === null || before.closedAt === open.endAt) {
    setDay(plan, before, { closedAt: input.end });
  }
  const applied = await commit(plan, input.clientId, "resolve_review", input.end);
  return resultOf(db, ctx, row, applied);
}

/* ── POST /punch/undo ─────────────────────────────────────────────────── */

async function undo(
  db: Database,
  ctx: SettingsContext,
  row: SettingsRow,
  clientId: string,
): Promise<PunchResultDto> {
  const userId = ctx.userId;
  const log = await findLog(db, userId, clientId);
  if (!log) throw notFound("Punch");
  if (log.undoneAt !== null) return resultOf(db, ctx, row, { log, replayed: true });
  const now = Date.now();
  if (now - log.receivedAt > UNDO_WINDOW_MS) {
    throw invalidState("Too late to undo. Edit the day instead.");
  }
  const latest = await db
    .select({ clientId: punchLog.clientId })
    .from(punchLog)
    .where(and(eq(punchLog.userId, userId), isNull(punchLog.undoneAt)))
    .orderBy(desc(punchLog.receivedAt))
    .limit(1)
    .get();
  if (latest && latest.clientId !== clientId) {
    throw invalidState("Undo the later punch first.");
  }

  const effect = parseEffect(log.effect);
  const ops: Batch = [];
  // 1. Remove what the punch created (frees the open-row slots).
  if (effect.created.segments.length > 0) {
    ops.push(
      db
        .delete(segments)
        .where(and(eq(segments.userId, userId), inArray(segments.id, effect.created.segments))),
    );
  }
  if (effect.created.absences.length > 0) {
    ops.push(
      db
        .delete(absences)
        .where(and(eq(absences.userId, userId), inArray(absences.id, effect.created.absences))),
    );
  }
  // 2. Put back what it changed or deleted.
  for (const s of effect.restore.segments) {
    const { id, ...values } = s;
    ops.push(
      db
        .update(segments)
        .set({ ...values, updatedAt: now })
        .where(and(eq(segments.userId, userId), eq(segments.id, id))),
    );
  }
  for (const a of effect.restore.absences) {
    const { id, ...values } = a;
    ops.push(
      db
        .update(absences)
        .set({ ...values, updatedAt: now })
        .where(and(eq(absences.userId, userId), eq(absences.id, id))),
    );
  }
  for (const a of effect.deleted.absences) {
    ops.push(db.insert(absences).values({ ...a, userId }));
  }
  for (const d of effect.restore.days) {
    const { id, ...values } = d;
    ops.push(
      db
        .update(workDays)
        .set({ ...values, updatedAt: now })
        .where(and(eq(workDays.userId, userId), eq(workDays.id, id))),
    );
  }
  ops.push(
    db
      .update(punchLog)
      .set({ undoneAt: now })
      .where(and(eq(punchLog.userId, userId), eq(punchLog.clientId, clientId))),
  );
  try {
    await runBatch(db, ops);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict("Something else is open now, so this can't be undone. Edit the day instead.");
    }
    throw error;
  }
  return resultOf(db, ctx, row, { log: { ...log, undoneAt: now }, replayed: false });
}

/* ── Routers ──────────────────────────────────────────────────────────── */

export const nowRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/", async (c) => {
    const { row, ctx } = await userContext(c);
    return c.json<NowDto>(await buildNow(c.var.db, ctx, row, Date.now()));
  })

  // Tag and note of an absence: the step-out sheet, the chips under
  // "Back to work", the gap after clocking in again.
  .patch("/absences/:id", async (c) => {
    const input = await parseBody(c, absenceNoteSchema);
    const { ctx } = await userContext(c);
    const db = c.var.db;
    const id = c.req.param("id");
    await assertTag(db, ctx.userId, input.tagId);
    const where = and(eq(absences.id, id), eq(absences.userId, ctx.userId));
    const existing = await db.select().from(absences).where(where).get();
    if (!existing) throw notFound("Absence");
    const changes: Partial<Pick<AbsenceRow, "tagId" | "note">> = {};
    if (input.tagId !== undefined) changes.tagId = input.tagId;
    if (input.note !== undefined) changes.note = input.note === "" ? null : input.note;
    const updated =
      Object.keys(changes).length > 0
        ? await db
            .update(absences)
            .set({ ...changes, updatedAt: Date.now() })
            .where(where)
            .returning()
            .get()
        : existing;
    return c.json<AbsenceDto>(toAbsenceDto(updated ?? existing));
  })

  // "Left early": the tag and note the day's shortfall is attributed to.
  .patch("/days/:date/shortfall", async (c) => {
    const date = parseValue(localDate, c.req.param("date"));
    const input = await parseBody(c, shortfallSchema);
    const { ctx } = await userContext(c);
    const db = c.var.db;
    await assertTag(db, ctx.userId, input.tagId);
    const record = await loadDay(db, ctx, date);
    if (!record.row) throw notFound("Work day");
    const changes: Partial<Pick<DaySnapshot, "shortfallTagId" | "shortfallNote">> = {};
    if (input.tagId !== undefined) changes.shortfallTagId = input.tagId;
    if (input.note !== undefined) changes.shortfallNote = input.note === "" ? null : input.note;
    if (Object.keys(changes).length > 0) {
      await db
        .update(workDays)
        .set({ ...changes, updatedAt: Date.now() })
        .where(and(eq(workDays.id, record.row.id), eq(workDays.userId, ctx.userId)));
    }
    const now = Date.now();
    return c.json<WorkDayDto>(toWorkDayDto(await loadDay(db, ctx, date), ctx, now));
  });

export const punchRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .post("/", async (c) => {
    const input = await parseBody(c, punchSchema);
    // Checked before userContext, which would seed settings for this account.
    if (input.expectUserId !== undefined && input.expectUserId !== c.var.user.id) {
      throw new HttpError(409, "wrong_user", "This punch belongs to someone else's account.");
    }
    const { row, ctx } = await userContext(c);
    return c.json<PunchResultDto>(await punch(c.var.db, ctx, row, input));
  })

  .post("/undo", async (c) => {
    const input = await parseBody(c, undoPunchSchema);
    const { row, ctx } = await userContext(c);
    return c.json<PunchResultDto>(await undo(c.var.db, ctx, row, input.clientId));
  })

  .post("/resolve-review", async (c) => {
    const input = await parseBody(c, resolveReviewSchema);
    const { row, ctx } = await userContext(c);
    return c.json<PunchResultDto>(await resolveReview(c.var.db, ctx, row, input));
  });
