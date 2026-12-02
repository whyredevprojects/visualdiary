/**
 * "Export everything" (Settings → Account): the JSON document and the CSV
 * built from it. Pure apart from its inputs, so it is unit-tested directly.
 */

import { zonedParts } from "@workspace/dates";
import type { AllowanceDto, SettingsDto, TagDto } from "../../shared/api/common";
import type { DataExportDto, ExportWorkDay } from "../../shared/api/settings";
import { msToMinutes } from "../../shared/domain";
import { defuseFormula } from "../../shared/export/timesheet";
import type {
  AbsenceRow,
  DayOverrideRow,
  PayPeriodSubmissionRow,
  SegmentRow,
  WorkDayRow,
} from "../db/schema";

export interface ExportInput {
  settings: SettingsDto;
  tags: TagDto[];
  allowances: AllowanceDto[];
  workDays: readonly WorkDayRow[];
  segments: readonly SegmentRow[];
  absences: readonly AbsenceRow[];
  overrides: readonly DayOverrideRow[];
  submitted: readonly PayPeriodSubmissionRow[];
  now: number;
}

export function buildExport(input: ExportInput): DataExportDto {
  const segsByDay = new Map<string, SegmentRow[]>();
  for (const s of input.segments)
    segsByDay.set(s.workDayId, [...(segsByDay.get(s.workDayId) ?? []), s]);
  const absByDay = new Map<string, AbsenceRow[]>();
  for (const a of input.absences)
    absByDay.set(a.workDayId, [...(absByDay.get(a.workDayId) ?? []), a]);

  const workDays = input.workDays.map(
    (d): ExportWorkDay => ({
      date: d.date,
      timeZone: d.timeZone,
      targetMinutes: d.targetMinutes,
      closedAt: d.closedAt,
      shortfallTagId: d.shortfallTagId,
      shortfallNote: d.shortfallNote,
      manual: d.manual,
      segments: (segsByDay.get(d.id) ?? []).map((s) => ({
        id: s.id,
        start: s.startAt,
        end: s.endAt,
        startZone: s.startZone,
        endZone: s.endZone,
        source: s.source,
        edited: s.edited,
        originalStart: s.originalStartAt,
        originalEnd: s.originalEndAt,
      })),
      absences: (absByDay.get(d.id) ?? []).map((a) => ({
        id: a.id,
        kind: a.kind,
        start: a.startAt,
        end: a.endAt,
        tagId: a.tagId,
        note: a.note,
        allowanceId: a.allowanceId,
        source: a.source,
        edited: a.edited,
        originalStart: a.originalStartAt,
        originalEnd: a.originalEndAt,
      })),
    }),
  );

  return {
    app: "sandglass",
    version: 1,
    exportedAt: input.now,
    settings: input.settings,
    tags: input.tags,
    allowances: input.allowances,
    workDays,
    overrides: input.overrides.map((o) => ({
      date: o.date,
      type: o.type,
      targetMinutes: o.targetMinutes,
      creditedMinutes: o.creditedMinutes,
      note: o.note,
    })),
    submittedPeriods: input.submitted.map((s) => ({
      start: s.periodStart,
      end: s.periodEnd,
      submittedAt: s.submittedAt,
    })),
  };
}

export const CSV_COLUMNS = [
  "record",
  "date",
  "kind",
  "start",
  "end",
  "time_zone",
  "minutes",
  "tag",
  "note",
  "source",
  "edited",
  "original_start",
  "original_end",
] as const;

/** One CSV cell: quoted when needed; text that a spreadsheet would run as a formula is defused. */
export function csvCell(value: string | number | boolean | null): string {
  if (value === null) return "";
  let text = String(value);
  if (typeof value === "string") text = defuseFormula(text);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** "2026-12-01 09:02" in `zone`. */
function wall(instant: number | null, zone: string): string | null {
  if (instant === null) return null;
  const p = zonedParts(instant, zone);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.date} ${pad(p.hour)}:${pad(p.minute)}`;
}

/**
 * One row per segment, absence and day override, in date order. Wall-clock
 * times are in the zone each row was punched in; minutes are the row's own
 * length (open rows are blank).
 */
export function buildCsv(data: DataExportDto): string {
  const tagName = new Map(data.tags.map((t) => [t.id, t.name]));
  type Row = { date: string; start: number; cells: (string | number | boolean | null)[] };
  const rows: Row[] = [];
  for (const d of data.workDays) {
    for (const s of d.segments) {
      const zone = s.startZone || d.timeZone;
      rows.push({
        date: d.date,
        start: s.start,
        cells: [
          "segment",
          d.date,
          "work",
          wall(s.start, zone),
          wall(s.end, s.endZone ?? zone),
          zone,
          s.end === null ? null : msToMinutes(s.end - s.start),
          null,
          null,
          s.source,
          s.edited,
          wall(s.originalStart, zone),
          wall(s.originalEnd, zone),
        ],
      });
    }
    for (const a of d.absences) {
      rows.push({
        date: d.date,
        start: a.start,
        cells: [
          "absence",
          d.date,
          a.kind,
          wall(a.start, d.timeZone),
          wall(a.end, d.timeZone),
          d.timeZone,
          a.end === null ? null : msToMinutes(a.end - a.start),
          a.tagId ? (tagName.get(a.tagId) ?? null) : null,
          a.note,
          a.source,
          a.edited,
          wall(a.originalStart, d.timeZone),
          wall(a.originalEnd, d.timeZone),
        ],
      });
    }
  }
  for (const o of data.overrides) {
    rows.push({
      date: o.date,
      start: 0,
      cells: [
        "override",
        o.date,
        o.type,
        null,
        null,
        null,
        o.creditedMinutes,
        null,
        o.note,
        null,
        null,
        null,
        null,
      ],
    });
  }
  rows.sort((a, b) => (a.date === b.date ? a.start - b.start : a.date < b.date ? -1 : 1));
  const lines = [CSV_COLUMNS.join(","), ...rows.map((r) => r.cells.map(csvCell).join(","))];
  return `${lines.join("\r\n")}\r\n`;
}
