/**
 * What one day contributes to the official time log (concept §3
 * "Timesheet", §8.1 and §8.4): worked plus allowance-covered time, as
 * decimal hours. Override credit (PTO, sick) counts toward balances but is
 * never exported, so leave days, days off and days with nothing worked
 * export as a blank cell.
 */

import type { DayTotals } from "./day";
import { formatHours, timesheetMinutes } from "./format";
import type { DisplayPrefs } from "./settings";

/** Minutes the day exports, rounded per the timesheet setting. */
export function exportMinutes(totals: DayTotals, prefs: Pick<DisplayPrefs, "rounding">): number {
  return timesheetMinutes(totals.exportMs, prefs.rounding);
}

/** The cell for "Copy hours", CSV and the hours column: "" when blank. */
export function exportCell(
  totals: DayTotals,
  prefs: Pick<DisplayPrefs, "rounding" | "hoursFormat" | "decimalPlaces">,
): string {
  const minutes = exportMinutes(totals, prefs);
  return minutes === 0 ? "" : formatHours(minutes, prefs);
}

/** Sum of the per-day rounded minutes (week subtotal, period total). */
export function sumExportMinutes(
  days: readonly DayTotals[],
  prefs: Pick<DisplayPrefs, "rounding">,
): number {
  return days.reduce((sum, d) => sum + exportMinutes(d, prefs), 0);
}
