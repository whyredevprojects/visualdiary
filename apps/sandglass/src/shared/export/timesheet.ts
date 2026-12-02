/**
 * The timesheet for one pay period (concept §3 "Timesheet", §8.1, §8.4),
 * as pure data, plus the text it is copied and downloaded as. Shared by the
 * Worker (GET /timesheet/:periodStart) and the browser, which rebuilds it
 * live from the same days.
 *
 * - One row per calendar day of the period, days off included.
 * - The hours column is what the official log wants: worked + allowance
 *   time, rounded per day, blank for days off, leave and days with nothing
 *   worked. Override credit is never exported (`exportCell`).
 * - Week subtotals and the period total are sums of the rounded days, so
 *   the column adds up on paper exactly as on screen.
 * - Balances follow the week line's rule: earlier days count in full, today
 *   only for its overtime until it is closed, future days not at all; days
 *   before `trackingSince` are ignored. Targets count every day.
 */

import { addDays, type LocalDate, weekdayOf, weekStartOf } from "@workspace/dates";
import {
  type ClockFormat,
  type DayOverride,
  type DayTotals,
  type DisplayPrefs,
  exportCell,
  exportMinutes,
  formatClock,
  formatDecimalHours,
  formatDurationHm,
  formatHours,
  type Instant,
  msToMinutes,
  OVERRIDE_LABELS,
  type OverrideType,
  type PayPeriod,
  type Weekday,
  type WeekStart,
  weekLine,
} from "../domain";

/** What the builder needs about one day (a WorkDayDto has all of it). */
export interface TimesheetDayInput {
  totals: DayTotals;
  timeZone: string;
  override: DayOverride | null;
  /** Any segment or absence was edited or added by hand. */
  edited: boolean;
  /** The day itself was added by hand. */
  manual: boolean;
}

export interface TimesheetRow {
  date: LocalDate;
  weekday: Weekday;
  /** Exported minutes (rounded); 0 when the cell is blank. */
  minutes: number;
  /** The hours cell exactly as copied: "8.75", "8:45" or "". */
  cell: string;
  firstIn: Instant | null;
  lastOut: Instant | null;
  /** Zone the day's times display in. */
  timeZone: string;
  /** Unpaid time away (absence not covered by an allowance). */
  breakMs: number;
  targetMs: number;
  creditedMs: number;
  balanceMs: number;
  overtimeMs: number;
  overrideCreditMs: number;
  override: OverrideType | null;
  edited: boolean;
  needsReview: boolean;
  provisional: boolean;
  /** Plain notes for copies and CSV: "PTO", "edited", "needs review", "+0:45 OT". */
  notes: string[];
}

export interface TimesheetTotals {
  /** Sum of the rounded exported minutes. */
  minutes: number;
  creditedMs: number;
  targetMs: number;
  /** Balance so far (see the module comment). */
  balanceMs: number;
}

export interface TimesheetWeek extends TimesheetTotals {
  /** First and last date of this week inside the period. */
  start: LocalDate;
  end: LocalDate;
  rows: TimesheetRow[];
}

export interface Timesheet {
  period: PayPeriod;
  rows: TimesheetRow[];
  weeks: TimesheetWeek[];
  total: TimesheetTotals;
  /** Dates that need review, oldest first. */
  needsReview: LocalDate[];
}

export interface TimesheetOptions {
  prefs: Pick<DisplayPrefs, "rounding" | "hoursFormat" | "decimalPlaces">;
  weekStartsOn: WeekStart;
  /** The current work date (balances stop here). */
  today: LocalDate;
  trackingSince: LocalDate | null;
}

function rowOf(day: TimesheetDayInput, opts: TimesheetOptions): TimesheetRow {
  const t = day.totals;
  const notes: string[] = [];
  if (day.override) notes.push(OVERRIDE_LABELS[day.override.type]);
  if (t.needsReview) notes.push("needs review");
  if (day.edited || day.manual) notes.push("edited");
  if (t.closed && t.overtimeMs > 0) {
    notes.push(`+${formatDurationHm(t.overtimeMs)} OT`);
  }
  return {
    date: t.date,
    weekday: weekdayOf(t.date),
    minutes: exportMinutes(t, opts.prefs),
    cell: exportCell(t, opts.prefs),
    firstIn: t.firstIn,
    lastOut: t.lastOut,
    timeZone: day.timeZone,
    breakMs: t.lostMs,
    targetMs: t.targetMs,
    creditedMs: t.creditedMs,
    balanceMs: t.balanceMs,
    overtimeMs: t.overtimeMs,
    overrideCreditMs: t.overrideCreditMs,
    override: day.override?.type ?? null,
    edited: day.edited || day.manual,
    needsReview: t.needsReview,
    provisional: t.provisional,
    notes,
  };
}

function totalsOf(
  rows: readonly TimesheetRow[],
  days: readonly DayTotals[],
  opts: TimesheetOptions,
): TimesheetTotals {
  const line = weekLine(days, opts.today, opts.trackingSince);
  return {
    minutes: rows.reduce((sum, r) => sum + r.minutes, 0),
    creditedMs: line.creditedMs,
    targetMs: line.targetMs,
    balanceMs: line.aheadMs,
  };
}

/** `days` must cover the period, one per date, in order. */
export function buildTimesheet(
  period: PayPeriod,
  days: readonly TimesheetDayInput[],
  opts: TimesheetOptions,
): Timesheet {
  const inPeriod = days.filter((d) => d.totals.date >= period.start && d.totals.date <= period.end);
  const rows = inPeriod.map((d) => rowOf(d, opts));

  const weeks: TimesheetWeek[] = [];
  let i = 0;
  while (i < rows.length) {
    const first = rows[i];
    if (!first) break;
    const weekStart = weekStartOf(first.date, opts.weekStartsOn);
    const weekEnd = addDays(weekStart, 6);
    const weekRows: TimesheetRow[] = [];
    const weekDays: DayTotals[] = [];
    while (i < rows.length) {
      const r = rows[i];
      const d = inPeriod[i];
      if (!r || !d || r.date > weekEnd) break;
      weekRows.push(r);
      weekDays.push(d.totals);
      i++;
    }
    const last = weekRows[weekRows.length - 1] ?? first;
    weeks.push({
      start: first.date,
      end: last.date,
      rows: weekRows,
      ...totalsOf(weekRows, weekDays, opts),
    });
  }

  return {
    period,
    rows,
    weeks,
    total: totalsOf(
      rows,
      inPeriod.map((d) => d.totals),
      opts,
    ),
    needsReview: rows.filter((r) => r.needsReview).map((r) => r.date),
  };
}

/* ── Getting it out ───────────────────────────────────────────────────── */

/** "Copy hours": one value per line in date order, blank lines for blank days. */
export function copyHoursText(sheet: Pick<Timesheet, "rows">): string {
  return sheet.rows.map((r) => r.cell).join("\n");
}

const SHORT_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export function shortWeekday(weekday: Weekday): string {
  return SHORT_WEEKDAYS[weekday - 1] ?? "";
}

/**
 * Keeps a spreadsheet from reading user text as a formula: a cell starting
 * with =, +, -, @, tab or CR gets a leading apostrophe. For text cells only;
 * numbers must stay numbers.
 */
export function defuseFormula(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

export const TABLE_HEADER = ["Date", "Day", "Hours", "In", "Out", "Unpaid break", "Notes"] as const;

/** The table as plain cells (header first, total last), for TSV and CSV. */
export function timesheetTable(
  sheet: Pick<Timesheet, "rows" | "total">,
  prefs: Pick<DisplayPrefs, "hoursFormat" | "decimalPlaces"> & { clockFormat: ClockFormat },
): string[][] {
  const clock = (at: Instant | null, zone: string) =>
    at === null ? "" : formatClock(at, zone, prefs.clockFormat);
  const out: string[][] = [[...TABLE_HEADER]];
  for (const r of sheet.rows) {
    out.push([
      r.date,
      shortWeekday(r.weekday),
      r.cell,
      clock(r.firstIn, r.timeZone),
      clock(r.lastOut, r.timeZone),
      r.breakMs > 0 ? formatDurationHm(r.breakMs) : "",
      // Notes carry user text (override, shortfall and absence notes, tag names).
      defuseFormula(r.notes.join("; ")),
    ]);
  }
  out.push(["Total", "", formatHours(sheet.total.minutes, prefs), "", "", "", ""]);
  return out;
}

/** Tab-separated, one line per row: pastes straight into spreadsheet cells. */
export function toTsv(table: readonly (readonly string[])[]): string {
  return table.map((row) => row.map((c) => c.replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");
}

/** RFC 4180 CSV (CRLF, quotes doubled). */
export function toCsv(table: readonly (readonly string[])[]): string {
  const quote = (c: string) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return `${table.map((row) => row.map(quote).join(",")).join("\r\n")}\r\n`;
}

export function csvFileName(period: Pick<PayPeriod, "start" | "end">): string {
  return `sandglass-timesheet-${period.start}-to-${period.end}.csv`;
}

/** Signed balance in hours for display beside a decimal column: "+1.50" / "−0.25". */
export function signedDecimalHours(ms: number, places = 2): string {
  const minutes = msToMinutes(ms);
  if (minutes === 0) return formatDecimalHours(0, places);
  const abs = formatDecimalHours(Math.abs(minutes), places);
  return minutes > 0 ? `+${abs}` : `−${abs}`;
}
