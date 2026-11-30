/**
 * Derived retrospective data: day-by-day team mood, a per-person mood map,
 * linked "threads" of entries and stretches of bad days.
 *
 * Everything is computed from the board payload in pure functions so the
 * retro view stays a thin rendering layer and the maths is unit-tested.
 */

import type { EntryDto, LinkDto, PersonDto, SentimentCounts } from "./api-types";
import type { IsoDate } from "./dates";

export interface DayMood {
  date: IsoDate;
  counts: SentimentCounts;
  /** (good − bad) / total, in [-1, 1]; null when nothing was logged. */
  score: number | null;
}

export interface PersonMood {
  person: PersonDto;
  counts: SentimentCounts;
  days: DayMood[];
}

export interface Thread {
  /**
   * Entries in cause-and-effect order: every entry comes after the entries
   * with arrows into it; ties (and cycles) fall back to start date.
   */
  entries: EntryDto[];
  links: LinkDto[];
}

export interface RoughPatch {
  person: PersonDto;
  startDate: IsoDate;
  endDate: IsoDate;
  days: number;
}

export interface SprintInsights {
  totals: SentimentCounts;
  team: DayMood[];
  people: PersonMood[];
  threads: Thread[];
  roughPatches: RoughPatch[];
}

export function emptyCounts(): SentimentCounts {
  return { good: 0, neutral: 0, bad: 0 };
}

export function moodScore(counts: SentimentCounts): number | null {
  const total = counts.good + counts.neutral + counts.bad;
  return total === 0 ? null : (counts.good - counts.bad) / total;
}

function dayMoods(days: readonly IsoDate[], entries: readonly EntryDto[]): DayMood[] {
  return days.map((date) => {
    const counts = emptyCounts();
    for (const entry of entries) {
      if (entry.startDate <= date && date <= entry.endDate) counts[entry.sentiment]++;
    }
    return { date, counts, score: moodScore(counts) };
  });
}

function countBySentiment(entries: readonly EntryDto[]): SentimentCounts {
  const counts = emptyCounts();
  for (const entry of entries) counts[entry.sentiment]++;
  return counts;
}

/** Connected components of the link graph (direction ignored), size ≥ 2. */
export function findThreads(entries: readonly EntryDto[], links: readonly LinkDto[]): Thread[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root) ?? root;
    // Path compression keeps later lookups flat.
    let node = id;
    while (node !== root) {
      const next = parent.get(node) ?? root;
      parent.set(node, root);
      node = next;
    }
    return root;
  };

  for (const entry of entries) parent.set(entry.id, entry.id);
  const validLinks = links.filter((l) => byId.has(l.fromEntryId) && byId.has(l.toEntryId));
  for (const link of validLinks) {
    const a = find(link.fromEntryId);
    const b = find(link.toEntryId);
    if (a !== b) parent.set(a, b);
  }

  const groups = new Map<string, Thread>();
  for (const link of validLinks) {
    const root = find(link.fromEntryId);
    const thread = groups.get(root) ?? { entries: [], links: [] };
    thread.links.push(link);
    groups.set(root, thread);
  }
  for (const entry of entries) {
    groups.get(find(entry.id))?.entries.push(entry);
  }

  const byStart = (a: EntryDto, b: EntryDto) =>
    a.startDate.localeCompare(b.startDate) || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  const threads = [...groups.values()];
  for (const thread of threads) thread.entries = causalOrder(thread.entries, thread.links, byStart);
  const earliest = (t: Thread) => [...t.entries].sort(byStart)[0];
  return threads.sort((a, b) => {
    const [firstA, firstB] = [earliest(a), earliest(b)];
    return b.entries.length - a.entries.length || (firstA && firstB ? byStart(firstA, firstB) : 0);
  });
}

/**
 * Topological order (Kahn's algorithm), always taking the earliest ready
 * entry. Arrows can form a cycle (A→B→A is blocked, A→B→C→A is not). When
 * nothing is ready, the earliest remaining entry *that sits on a cycle* is
 * placed next, which unblocks the cycle without putting any entry ahead of
 * a cause that is outside the cycle.
 */
function causalOrder(
  entries: readonly EntryDto[],
  links: readonly LinkDto[],
  compare: (a: EntryDto, b: EntryDto) => number,
): EntryDto[] {
  const incoming = new Map(entries.map((e) => [e.id, 0]));
  const outgoing = new Map<string, string[]>();
  for (const link of links) {
    incoming.set(link.toEntryId, (incoming.get(link.toEntryId) ?? 0) + 1);
    outgoing.set(link.fromEntryId, [...(outgoing.get(link.fromEntryId) ?? []), link.toEntryId]);
  }
  const remaining = [...entries].sort(compare);
  const placed = new Set<string>();

  /** Whether `id` can reach itself through entries not yet placed. */
  const onCycle = (id: string): boolean => {
    const seen = new Set<string>();
    const stack = [...(outgoing.get(id) ?? [])];
    while (stack.length > 0) {
      const next = stack.pop() as string;
      if (next === id) return true;
      if (seen.has(next) || placed.has(next)) continue;
      seen.add(next);
      stack.push(...(outgoing.get(next) ?? []));
    }
    return false;
  };

  const ordered: EntryDto[] = [];
  while (remaining.length > 0) {
    let index = remaining.findIndex((e) => incoming.get(e.id) === 0);
    if (index === -1)
      index = Math.max(
        remaining.findIndex((e) => onCycle(e.id)),
        0,
      );
    const [next] = remaining.splice(index, 1);
    if (!next) break;
    ordered.push(next);
    placed.add(next.id);
    for (const to of outgoing.get(next.id) ?? []) {
      const count = incoming.get(to) ?? 0;
      if (count > 0) incoming.set(to, count - 1);
    }
  }
  return ordered;
}

/** Runs of at least `minDays` consecutive sprint days with a negative mood. */
function findRoughPatches(people: readonly PersonMood[], minDays: number): RoughPatch[] {
  const patches: RoughPatch[] = [];
  for (const { person, days } of people) {
    let runStart = -1;
    const close = (endIndex: number) => {
      const length = endIndex - runStart + 1;
      const start = days[runStart];
      const end = days[endIndex];
      if (runStart >= 0 && length >= minDays && start && end) {
        patches.push({ person, startDate: start.date, endDate: end.date, days: length });
      }
      runStart = -1;
    };
    days.forEach((day, i) => {
      const negative = day.score !== null && day.score < 0;
      if (negative && runStart === -1) runStart = i;
      if (!negative && runStart !== -1) close(i - 1);
    });
    if (runStart !== -1) close(days.length - 1);
  }
  return patches.sort((a, b) => b.days - a.days || a.startDate.localeCompare(b.startDate));
}

export function computeInsights(input: {
  days: readonly IsoDate[];
  people: readonly PersonDto[];
  entries: readonly EntryDto[];
  links: readonly LinkDto[];
}): SprintInsights {
  const { days, people, entries, links } = input;
  const peopleMoods: PersonMood[] = people.map((person) => {
    const own = entries.filter((e) => e.authorId === person.id);
    return { person, counts: countBySentiment(own), days: dayMoods(days, own) };
  });
  return {
    totals: countBySentiment(entries),
    team: dayMoods(days, entries),
    people: peopleMoods,
    threads: findThreads(entries, links),
    roughPatches: findRoughPatches(peopleMoods, 2),
  };
}
