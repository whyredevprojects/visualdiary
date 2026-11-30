/**
 * Derived figures: today's intention and the Insights cards (concept.md §3, §5).
 * Nothing here is stored; everything is computed from entries at read time.
 */

import {
  addDays,
  datesBetween,
  isWorkingDay,
  type LocalDate,
  lastWorkingDayBefore,
  mondayOf,
  weekKeyOf,
} from "./dates";
import type { EntryStatus, EntryType, IntentionOutcome, Weekday } from "./domain";

/** The slice of an entry these computations need. */
export interface EntryFacts {
  date: LocalDate;
  type: EntryType;
  status: EntryStatus;
  doDifferently: string;
  intentionOutcome: IntentionOutcome | null;
  feel: number | null;
}

export interface DerivedIntention {
  text: string;
  source: "morning" | "previous_evening";
  fromDate: LocalDate;
}

type Lookup = (date: LocalDate, type: EntryType) => EntryFacts | undefined;

function lookupFor(entries: readonly EntryFacts[]): Lookup {
  const map = new Map<string, EntryFacts>();
  for (const e of entries) map.set(`${e.date}:${e.type}`, e);
  return (date, type) => map.get(`${date}:${type}`);
}

/**
 * The day's intention: the morning entry's intention if written, otherwise
 * the previous working day's evening "do differently" (drafts count: it is
 * still what the person wrote).
 */
export function deriveIntention(
  date: LocalDate,
  workingDays: readonly Weekday[],
  find: Lookup | readonly EntryFacts[],
): DerivedIntention | null {
  const get = typeof find === "function" ? find : lookupFor(find);
  const morning = get(date, "morning");
  const morningText = morning?.doDifferently.trim();
  if (morningText) return { text: morningText, source: "morning", fromDate: date };
  const prev = lastWorkingDayBefore(date, workingDays);
  const evening = get(prev, "evening");
  const eveningText = evening?.doDifferently.trim();
  if (eveningText) return { text: eveningText, source: "previous_evening", fromDate: prev };
  return null;
}

export interface Insights {
  totalEntries: number;
  rhythm: { date: string; reflected: boolean; isWorkingDay: boolean }[];
  feelByWeek: { weekKey: string; average: number | null }[];
  intentions: { held: number; partly: number; not: number; unanswered: number };
}

export const INSIGHT_WEEKS = 12;
export const INTENTION_DAYS = 28;

/**
 * - rhythm: every day from the Monday 11 weeks before this week up to today
 *   (12 ISO weeks, the current one partial); a day is reflected when it has a
 *   finished entry.
 * - feelByWeek: average evening stone per ISO week (2 decimals).
 * - intentions: over the last 28 days up to yesterday (today is still
 *   running), each day with an intention counts its evening outcome, or
 *   "unanswered" when there was none.
 */
export function computeInsights(
  entries: readonly EntryFacts[],
  today: LocalDate,
  workingDays: readonly Weekday[],
): Insights {
  const get = lookupFor(entries);
  const done = entries.filter((e) => e.status === "done");
  const reflected = new Set(done.map((e) => e.date));

  const start = addDays(mondayOf(today), -7 * (INSIGHT_WEEKS - 1));
  const rhythm = datesBetween(start, today).map((date) => ({
    date,
    reflected: reflected.has(date),
    isWorkingDay: isWorkingDay(date, workingDays),
  }));

  const feelSums = new Map<string, { sum: number; n: number }>();
  for (const e of done) {
    if (e.type !== "evening" || e.feel === null || e.date < start || e.date > today) continue;
    const key = weekKeyOf(e.date);
    const acc = feelSums.get(key) ?? { sum: 0, n: 0 };
    acc.sum += e.feel;
    acc.n += 1;
    feelSums.set(key, acc);
  }
  const feelByWeek: Insights["feelByWeek"] = [];
  for (let i = 0; i < INSIGHT_WEEKS; i++) {
    const weekKey = weekKeyOf(addDays(start, i * 7));
    const acc = feelSums.get(weekKey);
    feelByWeek.push({
      weekKey,
      average: acc ? Math.round((acc.sum / acc.n) * 100) / 100 : null,
    });
  }

  const intentions = { held: 0, partly: 0, not: 0, unanswered: 0 };
  for (const date of datesBetween(addDays(today, -INTENTION_DAYS), addDays(today, -1))) {
    if (!deriveIntention(date, workingDays, get)) continue;
    const outcome = get(date, "evening")?.intentionOutcome ?? null;
    if (outcome) intentions[outcome] += 1;
    else intentions.unanswered += 1;
  }

  return { totalEntries: done.length, rhythm, feelByWeek, intentions };
}
