/**
 * Journal calendar and Insights grids. Pure: unit-tested in calendar.test.ts.
 */

import type { EntryDto, InsightsDto, JottingDto } from "../../shared/api";
import { addDays, isoWeekday, monthRange, startOfWeek } from "./dates";

export interface CalendarCell {
  date: string;
  inMonth: boolean;
}

/** Weeks (Monday first) covering a month, padded with adjacent days. */
export function monthGrid(monthKey: string): CalendarCell[][] {
  const { from, to } = monthRange(monthKey);
  const weeks: CalendarCell[][] = [];
  let day = startOfWeek(from);
  while (day <= to) {
    const week: CalendarCell[] = [];
    for (let i = 0; i < 7; i++) {
      week.push({ date: day, inMonth: day.slice(0, 7) === monthKey });
      day = addDays(day, 1);
    }
    weeks.push(week);
  }
  return weeks;
}

export interface DaySummary {
  date: string;
  /** Evening stone, if any. */
  feel: number | null;
  hasMorning: boolean;
  hasEvening: boolean;
}

/** One summary per reflected date (any entry with text counts). */
export function summariseDays(entries: readonly EntryDto[]): Map<string, DaySummary> {
  const map = new Map<string, DaySummary>();
  for (const entry of entries) {
    const current = map.get(entry.date) ?? {
      date: entry.date,
      feel: null,
      hasMorning: false,
      hasEvening: false,
    };
    if (entry.type === "morning") current.hasMorning = true;
    else {
      current.hasEvening = true;
      current.feel = entry.feel;
    }
    map.set(entry.date, current);
  }
  return map;
}

/**
 * Entries grouped by date, newest date first; morning before evening. Each
 * date carries its jotting count; a date with only jottings is a group too.
 */
export function timeline(
  entries: readonly EntryDto[],
  jottings: readonly JottingDto[] = [],
): { date: string; entries: EntryDto[]; jottingCount: number }[] {
  const byDate = new Map<string, EntryDto[]>();
  for (const entry of entries) {
    const list = byDate.get(entry.date) ?? [];
    list.push(entry);
    byDate.set(entry.date, list);
  }
  const counts = new Map<string, number>();
  for (const j of jottings) {
    counts.set(j.date, (counts.get(j.date) ?? 0) + 1);
    if (!byDate.has(j.date)) byDate.set(j.date, []);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([date, list]) => ({
      date,
      entries: list.sort((a, b) => (a.type === b.type ? 0 : a.type === "morning" ? -1 : 1)),
      jottingCount: counts.get(date) ?? 0,
    }));
}

/**
 * The Rhythm card: 12 columns (weeks) × 7 rows (Mon–Sun). Cells are placed
 * by weekday so a partial first or last week still lines up.
 */
export function rhythmColumns(
  rhythm: InsightsDto["rhythm"],
): (InsightsDto["rhythm"][number] | null)[][] {
  const columns: (InsightsDto["rhythm"][number] | null)[][] = [];
  let current: (InsightsDto["rhythm"][number] | null)[] | null = null;
  let currentWeek = "";
  for (const cell of rhythm) {
    const week = startOfWeek(cell.date);
    if (!current || week !== currentWeek) {
      current = [null, null, null, null, null, null, null];
      columns.push(current);
      currentWeek = week;
    }
    current[isoWeekday(cell.date) - 1] = cell;
  }
  return columns;
}

export interface LinePoint {
  x: number;
  y: number;
  value: number;
  index: number;
}

/**
 * Maps weekly average stones (1–5) onto an SVG box. Weeks with no data are
 * gaps: the result is a list of segments so the line never invents values.
 */
export function feelLine(
  values: readonly (number | null)[],
  box: { width: number; height: number; padX: number; padY: number },
): LinePoint[][] {
  const n = values.length;
  const innerW = box.width - box.padX * 2;
  const innerH = box.height - box.padY * 2;
  const x = (i: number) => box.padX + (n <= 1 ? innerW / 2 : (innerW * i) / (n - 1));
  const y = (v: number) => box.padY + innerH - ((v - 1) / 4) * innerH;
  const segments: LinePoint[][] = [];
  let segment: LinePoint[] = [];
  values.forEach((value, index) => {
    if (value === null) {
      if (segment.length) segments.push(segment);
      segment = [];
      return;
    }
    segment.push({ x: x(index), y: y(value), value, index });
  });
  if (segment.length) segments.push(segment);
  return segments;
}

/** Proportions for the intentions bar; unanswered checks are left out. */
export function intentionShares(counts: InsightsDto["intentions"]): {
  total: number;
  held: number;
  partly: number;
  not: number;
} {
  const total = counts.held + counts.partly + counts.not;
  if (total === 0) return { total, held: 0, partly: 0, not: 0 };
  return {
    total,
    held: counts.held / total,
    partly: counts.partly / total,
    not: counts.not / total,
  };
}
