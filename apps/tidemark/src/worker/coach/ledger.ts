/**
 * The coach's memory layers (docs/tidemark/ai-coaching.md §3): experiments
 * and check-ins, the theme ledger, weekly/monthly memories, talk-to history
 * and the strain counter. Everything is loaded through the user id.
 */

import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { CoachMemoryItemDto, ExperimentDto } from "../../shared/api";
import type { TalkTo } from "../../shared/coach";
import { addDays, localDate } from "../../shared/dates";
import { TALK_TO_COOLDOWN_DAYS } from "../../shared/domain";
import type { Database } from "../db/client";
import {
  type ExperimentRow,
  experimentCheckins,
  experiments,
  type MemoryRow,
  memories,
  type ThemeRow,
  talkToSuggestions,
  themes,
} from "../db/schema";
import { newId } from "../lib/ids";
import type { ExperimentContext, SuggestionContext, ThemeContext } from "./context";

const DAY_MS = 86_400_000;
/** Talk-to pairs the user answered "helpful" / "don't suggest" stay suppressed this long. */
export const TALK_TO_SUPPRESS_DAYS = 30;
/** Themes not seen for six weeks are archived (left out of context). */
export const THEME_ARCHIVE_DAYS = 42;
const THEME_DATES_KEPT = 30;
const MAX_THEMES_IN_CONTEXT = 8;

/* ---------------------------- experiments ------------------------------- */

export async function experimentDtos(
  db: Database,
  userId: string,
  rows?: ExperimentRow[],
): Promise<ExperimentDto[]> {
  const list =
    rows ??
    (await db
      .select()
      .from(experiments)
      .where(eq(experiments.userId, userId))
      .orderBy(desc(experiments.createdAt))
      .all());
  if (list.length === 0) return [];
  const checkins = await db
    .select()
    .from(experimentCheckins)
    .where(
      and(
        eq(experimentCheckins.userId, userId),
        inArray(
          experimentCheckins.experimentId,
          list.map((e) => e.id),
        ),
      ),
    )
    .orderBy(asc(experimentCheckins.date))
    .all();
  return list.map((e) => ({
    id: e.id,
    title: e.title,
    plan: e.plan,
    why: e.why,
    status: e.status,
    sourceNoteId: e.sourceNoteId,
    reviewAfterDays: e.reviewAfterDays,
    createdAt: e.createdAt,
    closedAt: e.closedAt,
    checkins: checkins
      .filter((c) => c.experimentId === e.id)
      .map((c) => ({ date: c.date, outcome: c.outcome, evidence: c.evidence })),
  }));
}

export async function activeExperimentCount(db: Database, userId: string): Promise<number> {
  const rows = await db
    .select({ id: experiments.id })
    .from(experiments)
    .where(and(eq(experiments.userId, userId), eq(experiments.status, "active")))
    .all();
  return rows.length;
}

/**
 * Experiments for the prompt with short aliases: all active ones, then the
 * last three closed. For a month, every experiment active at any point in it.
 */
export async function experimentContext(
  db: Database,
  userId: string,
  timeZone: string,
  period?: { fromMs: number; toMs: number },
): Promise<ExperimentContext[]> {
  let rows: ExperimentRow[];
  if (period) {
    rows = await db
      .select()
      .from(experiments)
      .where(
        and(
          eq(experiments.userId, userId),
          lt(experiments.createdAt, period.toMs),
          or(isNull(experiments.closedAt), gte(experiments.closedAt, period.fromMs)),
        ),
      )
      .orderBy(asc(experiments.createdAt))
      .all();
  } else {
    const active = await db
      .select()
      .from(experiments)
      .where(and(eq(experiments.userId, userId), eq(experiments.status, "active")))
      .orderBy(asc(experiments.createdAt))
      .all();
    const closed = await db
      .select()
      .from(experiments)
      .where(and(eq(experiments.userId, userId), isNotNull(experiments.closedAt)))
      .orderBy(desc(experiments.closedAt))
      .limit(3)
      .all();
    rows = [...active, ...closed];
  }
  const dtos = await experimentDtos(db, userId, rows);
  return dtos.map((e, i) => ({
    alias: `x${i + 1}`,
    id: e.id,
    title: e.title,
    plan: e.plan,
    status: e.status,
    started: localDate(e.createdAt, timeZone),
    checkins: e.checkins.slice(-5),
  }));
}

/* ------------------------------- themes --------------------------------- */

function parseDates(json: string): string[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((d): d is string => typeof d === "string") : [];
  } catch {
    return [];
  }
}

export async function activeThemes(
  db: Database,
  userId: string,
  today: string,
): Promise<ThemeRow[]> {
  return db
    .select()
    .from(themes)
    .where(
      and(eq(themes.userId, userId), gte(themes.lastSeen, addDays(today, -THEME_ARCHIVE_DAYS))),
    )
    .orderBy(desc(themes.count), desc(themes.lastSeen))
    .all();
}

export function themeContext(rows: readonly ThemeRow[], today: string): ThemeContext[] {
  const since = addDays(today, -14);
  return rows.slice(0, MAX_THEMES_IN_CONTEXT).map((t) => ({
    key: t.key,
    label: t.label,
    kind: t.kind,
    withinControl: t.withinControl,
    count: t.count,
    firstSeen: t.firstSeen,
    lastSeen: t.lastSeen,
    recentDates: parseDates(t.dates).filter((d) => d >= since),
  }));
}

export function themeDates(row: ThemeRow): string[] {
  return parseDates(row.dates);
}

/**
 * Merges themes by key: count grows by the newly seen dates, lastSeen moves
 * forward, the newest label wins. `create: false` only updates known themes
 * (evening patterns carry no label or kind).
 */
export async function mergeThemes(
  db: Database,
  userId: string,
  seen: readonly {
    key: string;
    label?: string;
    kind?: ThemeRow["kind"];
    withinControl?: ThemeRow["withinControl"];
    dates: readonly string[];
  }[],
  fallbackDate: string,
  create = true,
): Promise<void> {
  const now = Date.now();
  for (const t of seen) {
    const dates = t.dates.length > 0 ? [...t.dates] : [fallbackDate];
    const existing = await db
      .select()
      .from(themes)
      .where(and(eq(themes.userId, userId), eq(themes.key, t.key)))
      .get();
    if (existing) {
      const known = new Set(parseDates(existing.dates));
      const fresh = dates.filter((d) => !known.has(d));
      const all = [...known, ...fresh].sort().slice(-THEME_DATES_KEPT);
      await db
        .update(themes)
        .set({
          label: t.label ?? existing.label,
          kind: t.kind ?? existing.kind,
          withinControl: t.withinControl ?? existing.withinControl,
          count: existing.count + fresh.length,
          firstSeen: [existing.firstSeen, ...dates].sort()[0] ?? existing.firstSeen,
          lastSeen: [existing.lastSeen, ...dates].sort().at(-1) ?? existing.lastSeen,
          dates: JSON.stringify(all),
          updatedAt: now,
        })
        .where(eq(themes.id, existing.id));
    } else if (create && t.label && t.kind && t.withinControl) {
      const sorted = [...new Set(dates)].sort();
      await db
        .insert(themes)
        .values({
          id: newId(),
          userId,
          key: t.key,
          label: t.label,
          kind: t.kind,
          withinControl: t.withinControl,
          count: sorted.length,
          firstSeen: sorted[0] ?? fallbackDate,
          lastSeen: sorted.at(-1) ?? fallbackDate,
          dates: JSON.stringify(sorted),
          updatedAt: now,
        })
        .onConflictDoNothing();
    }
  }
}

/* ------------------------------ memories -------------------------------- */

export function toMemoryDto(row: MemoryRow): CoachMemoryItemDto {
  return {
    id: row.id,
    kind: row.kind,
    periodKey: row.periodKey,
    text: row.text,
    stale: row.stale,
    editedByUser: row.editedByUser,
    updatedAt: row.updatedAt,
  };
}

/** Fresh (not stale) memories of a kind, newest period first. */
export function freshMemories(
  db: Database,
  userId: string,
  kind: "weekly" | "monthly",
  options: { before?: string; keys?: string[]; limit?: number } = {},
) {
  const conditions = [
    eq(memories.userId, userId),
    eq(memories.kind, kind),
    eq(memories.stale, false),
  ];
  if (options.before) conditions.push(lt(memories.periodKey, options.before));
  if (options.keys) conditions.push(inArray(memories.periodKey, options.keys));
  const q = db
    .select()
    .from(memories)
    .where(and(...conditions))
    .orderBy(desc(memories.periodKey));
  return options.limit ? q.limit(options.limit).all() : q.all();
}

/** Writes a synthesis memory, unless the user has edited a current one. */
export async function writeMemory(
  db: Database,
  userId: string,
  kind: "weekly" | "monthly",
  periodKey: string,
  text: string,
  headline: string | null,
): Promise<void> {
  const existing = await db
    .select()
    .from(memories)
    .where(
      and(eq(memories.userId, userId), eq(memories.kind, kind), eq(memories.periodKey, periodKey)),
    )
    .get();
  if (existing?.editedByUser && !existing.stale) return;
  const now = Date.now();
  await db
    .insert(memories)
    .values({
      id: existing?.id ?? newId(),
      userId,
      kind,
      periodKey,
      text,
      stale: false,
      editedByUser: false,
      headline,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [memories.userId, memories.kind, memories.periodKey],
      set: { text, stale: false, editedByUser: false, headline, updatedAt: now },
    });
}

/* ------------------------------- talk-to -------------------------------- */

export function recentSuggestions(db: Database, userId: string, now: number) {
  return db
    .select()
    .from(talkToSuggestions)
    .where(
      and(
        eq(talkToSuggestions.userId, userId),
        gte(talkToSuggestions.shownAt, now - TALK_TO_SUPPRESS_DAYS * DAY_MS),
      ),
    )
    .orderBy(desc(talkToSuggestions.shownAt))
    .all();
}

type SuggestionRow = Awaited<ReturnType<typeof recentSuggestions>>[number];

/** Cooldown (§4.2): same who + theme within 14 days, or answered within 30. */
export function coolingDown(rows: readonly SuggestionRow[], now: number) {
  return (who: TalkTo["who"], themeKey: string | null) =>
    rows.some(
      (r) =>
        r.who === who &&
        (r.themeKey ?? null) === themeKey &&
        (r.shownAt >= now - TALK_TO_COOLDOWN_DAYS * DAY_MS ||
          r.response === "helpful" ||
          r.response === "dont_suggest"),
    );
}

export function suggestionContext(
  rows: readonly SuggestionRow[],
  timeZone: string,
): SuggestionContext[] {
  return rows.map((r) => ({
    date: localDate(r.shownAt, timeZone),
    who: r.who,
    themeKey: r.themeKey,
    response:
      r.response === "helpful"
        ? "raised_it"
        : r.response === "dont_suggest"
          ? "not_for_me"
          : "none",
  }));
}
