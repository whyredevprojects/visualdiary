/**
 * Journal reads and the rules shared by several routes. Every query is
 * scoped by user id: loading through the caller's id is the authorization.
 */

import { HttpError } from "@workspace/accounts/server";
import { and, asc, between, eq, inArray } from "drizzle-orm";
import type { EntryDto, IntentionDto, OpenReviewDto } from "../shared/api";
import { isValidDate, type LocalDate, monthKeyOf, weekKeyOf } from "../shared/dates";
import type { EntryType, PeriodType, Weekday } from "../shared/domain";
import { deriveIntention, type EntryFacts } from "../shared/insights";
import { candidateReviewPeriods, reviewWindow } from "../shared/periods";
import { isoDate } from "../shared/schemas";
import type { Database } from "./db/client";
import { coachNotes, type EntryRow, entries, memories, reviews } from "./db/schema";
import { toEntryDto } from "./dto";
import { parseValue } from "./lib/validation";

/** 403 for writes outside an editing or review window. */
export const readOnly = (message: string) => new HttpError(403, "read_only", message);

export const calendarDate = isoDate.refine(isValidDate, "Not a real calendar date");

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

export async function openReviewsFor(
  db: Database,
  userId: string,
  today: LocalDate,
  timeZone: string,
  workingDays: readonly Weekday[],
  now: number,
): Promise<OpenReviewDto[]> {
  const open = candidateReviewPeriods(today).filter(
    (p) => reviewWindow(p.type, p.key, timeZone, workingDays, now).state === "open",
  );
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

/**
 * An entry was deleted or hidden from the coach: its notes go, and the
 * weekly and monthly memories that covered it are marked stale (§3.2, §7.2).
 */
export async function forgetEntryForCoach(
  db: Database,
  userId: string,
  date: LocalDate,
  type: EntryType,
): Promise<void> {
  await db.batch([
    db
      .delete(coachNotes)
      .where(and(eq(coachNotes.userId, userId), eq(coachNotes.targetKey, `${date}:${type}`))),
    db
      .update(memories)
      .set({ stale: true })
      .where(
        and(
          eq(memories.userId, userId),
          inArray(memories.periodKey, [weekKeyOf(date), monthKeyOf(date)]),
        ),
      ),
  ]);
}

/** A review was hidden from the coach: its notes go and its memory turns stale. */
export async function forgetReviewForCoach(
  db: Database,
  userId: string,
  periodType: PeriodType,
  periodKey: string,
): Promise<void> {
  await db.batch([
    db
      .delete(coachNotes)
      .where(
        and(eq(coachNotes.userId, userId), eq(coachNotes.targetKey, `${periodType}:${periodKey}`)),
      ),
    db
      .update(memories)
      .set({ stale: true })
      .where(and(eq(memories.userId, userId), eq(memories.periodKey, periodKey))),
  ]);
}

export function hasText(...values: readonly string[]): boolean {
  return values.some((v) => v.trim() !== "");
}

export type { EntryDto };
