/**
 * Calendar and time-zone arithmetic for Tidemark (docs/tidemark/concept.md §3).
 *
 * The general helpers live in the shared @workspace/dates package (Sandglass
 * uses them too); this module re-exports them and adds Tidemark's own entry
 * rules. Tidemark's day rolls over at DAY_ROLLOVER_HOUR (04:00), which is
 * the package default.
 */

import { diffDays, type LocalDate, localDate, weekdayName } from "@workspace/dates";

export * from "@workspace/dates";

/**
 * How the morning prompt names the last working day: "yesterday" when it
 * was the previous calendar day, otherwise its weekday name ("Friday").
 */
export function lastWorkingDayLabel(today: LocalDate, lastWorking: LocalDate): string {
  return diffDays(lastWorking, today) === 1 ? "yesterday" : weekdayName(lastWorking);
}

/* ------------------------------------------------------------------------ */
/* Entry rules                                                               */
/* ------------------------------------------------------------------------ */

/** Daily entries can be written for today and the previous `daysBack` days. */
export function isEntryEditable(date: LocalDate, today: LocalDate, daysBack = 7): boolean {
  return date <= today && diffDays(date, today) <= daysBack;
}

/** An entry is "written later" when it was created after its day had ended. */
export function isBackfilled(date: LocalDate, createdAt: number, timeZone: string): boolean {
  return localDate(createdAt, timeZone) > date;
}
