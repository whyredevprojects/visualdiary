/**
 * DTOs for settings, allowances, push devices and data export.
 *
 * Endpoints:
 *   PATCH  /settings                  SettingsDto ← UpdateSettingsInput (common.ts)
 *   POST   /settings/onboarded        SettingsDto
 *   GET    /allowances                AllowanceDto[] (archived included)
 *   POST   /allowances                AllowanceDto ← CreateAllowanceInput
 *   PATCH  /allowances/:id            AllowanceDto ← UpdateAllowanceInput
 *   DELETE /allowances/:id            204 (archives; the built-in Lunch one is refused, 409)
 *   GET    /push/subscriptions        PushDeviceDto[]
 *   POST   /push/subscriptions        PushDeviceDto ← PushSubscribeInput (upsert by endpoint)
 *   DELETE /push/subscriptions        204 ← { endpoint }
 *   POST   /push/test                 PushTestResultDto (one a minute; 429 otherwise)
 *   GET    /data/export?format=json   DataExportDto (as a download)
 *   GET    /data/export?format=csv    text/csv (one row per segment, absence and day override)
 *   DELETE /data                      204 ← { confirm: "delete" } (every Sandglass row; the account stays)
 */

import type { LocalDate } from "../domain";
import type { AllowanceDto, SettingsDto, TagDto } from "./common";

export type { AllowanceDto } from "./common";

export interface PushDeviceDto {
  id: string;
  endpoint: string;
  label: string;
  createdAt: number;
  lastSuccessAt: number | null;
}

export interface PushTestResultDto {
  /** How many devices accepted the test notification. */
  sent: number;
}

/** One exported work day with its rows (instants in epoch ms, durations in minutes). */
export interface ExportWorkDay {
  date: LocalDate;
  timeZone: string;
  targetMinutes: number;
  closedAt: number | null;
  shortfallTagId: string | null;
  shortfallNote: string | null;
  manual: boolean;
  segments: {
    id: string;
    start: number;
    end: number | null;
    startZone: string;
    endZone: string | null;
    source: string;
    edited: boolean;
    originalStart: number | null;
    originalEnd: number | null;
  }[];
  absences: {
    id: string;
    kind: string;
    start: number;
    end: number | null;
    tagId: string | null;
    note: string | null;
    allowanceId: string | null;
    source: string;
    edited: boolean;
    originalStart: number | null;
    originalEnd: number | null;
  }[];
}

export interface ExportOverride {
  date: LocalDate;
  type: string;
  targetMinutes: number | null;
  creditedMinutes: number;
  note: string | null;
}

/** GET /data/export?format=json: everything Sandglass stores for the user. */
export interface DataExportDto {
  app: "sandglass";
  version: 1;
  exportedAt: number;
  settings: SettingsDto;
  tags: TagDto[];
  allowances: AllowanceDto[];
  workDays: ExportWorkDay[];
  overrides: ExportOverride[];
  submittedPeriods: { start: LocalDate; end: LocalDate; submittedAt: number }[];
}
