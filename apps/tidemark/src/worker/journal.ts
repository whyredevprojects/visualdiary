/**
 * Journal reads and the rules shared by several routes. Every query is
 * scoped by user id: loading through the caller's id is the authorization.
 */

import { HttpError } from "@workspace/accounts/server";
import { and, asc, between, eq, inArray, or } from "drizzle-orm";
import type { EntryDto, IntentionDto, OpenReviewDto } from "../shared/api";
import {
  isSupportedYear,
  isValidDate,
  type LocalDate,
  MAX_YEAR,
  MIN_YEAR,
  monthKeyOf,
  weekKeyOf,
  weekRange,
} from "../shared/dates";
import type { EntryType, PeriodType, Weekday } from "../shared/domain";
import { deriveIntention, type EntryFacts } from "../shared/insights";
import {
  candidateReviewPeriods,
  isSkipped,
  periodRange,
  reviewWindow,
  type SkippedThrough,
} from "../shared/periods";
import { isoDate } from "../shared/schemas";
import type { Database } from "./db/client";
import {
  coachNoteSources,
  coachNotes,
  type EntryRow,
  entries,
  experimentCheckins,
  experiments,
  jottings,
  memories,
  reviewSkips,
  reviews,
  talkToSuggestions,
} from "./db/schema";
import { toEntryDto } from "./dto";
import { parseValue } from "./lib/validation";

/** 403 for writes outside an editing or review window. */
export const readOnly = (message: string) => new HttpError(403, "read_only", message);

export const calendarDate = isoDate
  .refine(isValidDate, "Not a real calendar date")
  .refine(isSupportedYear, `Dates must be between ${MIN_YEAR} and ${MAX_YEAR}`);

export function parseDateParam(value: string | undefined): LocalDate {
  return parseValue(calendarDate, value);
}

export function entriesBetween(db: Database, userId: string, from: LocalDate, to: LocalDate) {
  return db
    .select()
    .from(entries)
    .where(and(eq(entries.userId, userId), between(entries.date, from, to)))
    .orderBy(asc(entries.date), asc(entries.type))
    .all();
}

/** A user's jottings between two journal dates (inclusive), oldest first. */
export function jottingsBetween(db: Database, userId: string, from: LocalDate, to: LocalDate) {
  return db
    .select()
    .from(jottings)
    .where(and(eq(jottings.userId, userId), between(jottings.date, from, to)))
    .orderBy(asc(jottings.date), asc(jottings.occurredAt))
    .all();
}

export function findEntry(
  rows: readonly EntryRow[],
  date: LocalDate,
  type: EntryType,
): EntryRow | undefined {
  return rows.find((r) => r.date === date && r.type === type);
}

export function entryOrNull(rows: readonly EntryRow[], date: LocalDate, type: EntryType) {
  const row = findEntry(rows, date, type);
  return row ? toEntryDto(row) : null;
}

export function factsOf(rows: readonly EntryRow[]): EntryFacts[] {
  return rows.map((r) => ({
    date: r.date,
    type: r.type,
    status: r.status,
    doDifferently: r.doDifferently,
    intentionOutcome: r.intentionOutcome,
    feel: r.feel,
  }));
}

export function intentionFor(
  date: LocalDate,
  workingDays: readonly Weekday[],
  rows: readonly EntryRow[],
): IntentionDto | null {
  return deriveIntention(date, workingDays, factsOf(rows));
}

/** The user's skips among the given periods, as the newest skipped key per kind. */
export async function skippedThrough(
  db: Database,
  userId: string,
  periods: readonly { type: PeriodType; key: string }[],
): Promise<SkippedThrough> {
  if (periods.length === 0) return {};
  const rows = await db
    .select({ type: reviewSkips.periodType, key: reviewSkips.periodKey })
    .from(reviewSkips)
    .where(
      and(
        eq(reviewSkips.userId, userId),
        inArray(
          reviewSkips.periodKey,
          periods.map((p) => p.key),
        ),
      ),
    )
    .all();
  const out: SkippedThrough = {};
  for (const r of rows) {
    const current = out[r.type];
    if (current === undefined || r.key > current) out[r.type] = r.key;
  }
  return out;
}

/** Review periods whose window is open now, leaving out the ones the user skipped. */
export async function openReviewsFor(
  db: Database,
  userId: string,
  today: LocalDate,
  timeZone: string,
  workingDays: readonly Weekday[],
  now: number,
): Promise<OpenReviewDto[]> {
  const candidates = candidateReviewPeriods(today).filter(
    (p) => reviewWindow(p.type, p.key, timeZone, workingDays, now).state === "open",
  );
  if (candidates.length === 0) return [];
  const skipped = await skippedThrough(db, userId, candidates);
  const open = candidates.filter((p) => !isSkipped(skipped, p.type, p.key));
  if (open.length === 0) return [];
  const rows = await db
    .select({ type: reviews.periodType, key: reviews.periodKey, status: reviews.status })
    .from(reviews)
    .where(
      and(
        eq(reviews.userId, userId),
        inArray(
          reviews.periodKey,
          open.map((p) => p.key),
        ),
      ),
    )
    .all();
  return open.map((p) => ({
    periodType: p.type,
    periodKey: p.key,
    status: rows.find((r) => r.type === p.type && r.key === p.key)?.status ?? "missing",
  }));
}

type SourceRef = { kind: "entry" | "review" | "jotting"; id: string };

/**
 * The ids of a user's notes that target `targetKey` (when given) or were
 * built from the given source. No note targets a jotting, so jottings pass null.
 */
function notesFrom(db: Database, userId: string, targetKey: string | null, source: SourceRef) {
  const fromSource = inArray(
    coachNotes.id,
    db
      .select({ id: coachNoteSources.noteId })
      .from(coachNoteSources)
      .where(
        and(
          eq(coachNoteSources.userId, userId),
          eq(coachNoteSources.sourceKind, source.kind),
          eq(coachNoteSources.sourceId, source.id),
        ),
      ),
  );
  return db
    .select({ id: coachNotes.id })
    .from(coachNotes)
    .where(
      and(
        eq(coachNotes.userId, userId),
        targetKey === null ? fromSource : or(eq(coachNotes.targetKey, targetKey), fromSource),
      ),
    );
}

/**
 * Deletes every note built from a source: the one that targets it and any
 * later note whose prompt (and so `sent_text`) included its text, such as
 * the next evenings, the next morning and the week's synthesis. Notes are
 * derived data; deleting them is what §7.2 promises. Accepted experiments
 * stay, unlinked, as when a note is deleted by hand.
 */
function deleteNotesFrom(
  db: Database,
  userId: string,
  targetKey: string | null,
  source: SourceRef,
) {
  return [
    // A check-in keeps the phrase the evening note relied on (routes/coach.ts
    // POST /experiments/:id/checkins copies it from the note targeting that
    // date). That phrase may quote the source, so it goes with the note.
    db
      .update(experimentCheckins)
      .set({ evidence: null })
      .where(
        and(
          eq(experimentCheckins.userId, userId),
          inArray(
            experimentCheckins.date,
            db
              .select({ date: coachNotes.targetDate })
              .from(coachNotes)
              .where(
                and(
                  eq(coachNotes.userId, userId),
                  eq(coachNotes.touchpoint, "evening"),
                  inArray(coachNotes.id, notesFrom(db, userId, targetKey, source)),
                ),
              ),
          ),
        ),
      ),
    db
      .update(experiments)
      .set({ sourceNoteId: null })
      .where(
        and(
          eq(experiments.userId, userId),
          inArray(experiments.sourceNoteId, notesFrom(db, userId, targetKey, source)),
        ),
      ),
    db
      .update(talkToSuggestions)
      .set({ noteId: null })
      .where(
        and(
          eq(talkToSuggestions.userId, userId),
          inArray(talkToSuggestions.noteId, notesFrom(db, userId, targetKey, source)),
        ),
      ),
    db
      .delete(coachNotes)
      .where(
        and(
          eq(coachNotes.userId, userId),
          inArray(coachNotes.id, notesFrom(db, userId, targetKey, source)),
        ),
      ),
  ] as const;
}

/**
 * The memory periods whose synthesis may have read something dated `date`:
 * its ISO week, and every month that week overlaps (a monthly synthesis
 * reads the weekly memories of all weeks overlapping the month), plus the
 * date's own month.
 */
export function coveringMemoryKeys(date: LocalDate): string[] {
  const week = weekKeyOf(date);
  const { from, to } = weekRange(week);
  return [...new Set([week, monthKeyOf(from), monthKeyOf(to), monthKeyOf(date)])];
}

/**
 * An entry was deleted or hidden from the coach: the statements that delete
 * the notes built from it and mark the weekly and monthly memories that
 * covered it stale (§3.2, §7.2). Callers run them in one db.batch with the
 * entry change itself, so the two can't come apart.
 */
export function forgetEntryStatements(
  db: Database,
  userId: string,
  entry: { id: string; date: LocalDate; type: EntryType },
) {
  return [
    ...deleteNotesFrom(db, userId, `${entry.date}:${entry.type}`, { kind: "entry", id: entry.id }),
    db
      .update(memories)
      .set({ stale: true })
      .where(
        and(
          eq(memories.userId, userId),
          inArray(memories.periodKey, coveringMemoryKeys(entry.date)),
        ),
      ),
  ] as const;
}

/** A review was hidden from the coach: its notes (and those built from it) go, its memory turns stale. */
export function forgetReviewStatements(
  db: Database,
  userId: string,
  review: { id: string; periodType: PeriodType; periodKey: string },
) {
  const { from, to } = periodRange(review.periodType, review.periodKey);
  // A weekly review's text also fed the monthly synthesis of its month(s).
  const keys = [...new Set([review.periodKey, monthKeyOf(from), monthKeyOf(to)])];
  return [
    ...deleteNotesFrom(db, userId, `${review.periodType}:${review.periodKey}`, {
      kind: "review",
      id: review.id,
    }),
    db
      .update(memories)
      .set({ stale: true })
      .where(and(eq(memories.userId, userId), inArray(memories.periodKey, keys))),
  ] as const;
}

/**
 * A jotting was deleted or hidden from the coach: delete every note whose
 * prompt included it, and mark that week's and month's memories stale.
 * Run in one db.batch with the change itself.
 */
export function forgetJottingStatements(
  db: Database,
  userId: string,
  jotting: { id: string; date: LocalDate },
) {
  return [
    ...deleteNotesFrom(db, userId, null, { kind: "jotting", id: jotting.id }),
    db
      .update(memories)
      .set({ stale: true })
      .where(
        and(
          eq(memories.userId, userId),
          inArray(memories.periodKey, coveringMemoryKeys(jotting.date)),
        ),
      ),
  ] as const;
}

export function hasText(...values: readonly string[]): boolean {
  return values.some((v) => v.trim() !== "");
}

export type { EntryDto };
