/**
 * The JSON API contract shared by every feature (features add their own
 * DTOs in src/shared/api/<feature>.ts).
 *
 * Every endpoint is under /api. Bodies are JSON. Errors use ApiErrorBody
 * with an HTTP status; validation errors are 400 with `fields`. Instants
 * are epoch milliseconds (UTC); dates are local work dates "YYYY-MM-DD" in
 * the user's zone with the 04:00 rollover; durations and targets in DTOs
 * are minutes unless the name ends in `Ms`.
 *
 * Endpoints (feature area in brackets; see apps/sandglass/README.md):
 *   GET    /config                    PublicConfigDto (public)        [foundation]
 *   *      /auth/*                    better-auth                     [foundation]
 *   GET    /me                        MeDto                           [foundation]
 *   PATCH  /settings                  SettingsDto ← UpdateSettingsInput [settings_pwa]
 *   POST   /settings/onboarded        SettingsDto                     [settings_pwa]
 *   GET    /tags                      TagDto[] (incl. archived)       [stats_tags]
 *   GET    /days?from=&to=            WorkDayDto[] (every date, ≤ 400) [timesheet_history]
 *   GET    /days/:date                WorkDayDto                      [timesheet_history]
 *   /now, /punch                      see shared/api/now.ts           [now]
 *   /days/*, /timesheet               see shared/api/timesheet.ts     [timesheet_history]
 *   /stats, /tags                     see shared/api/stats.ts         [stats_tags]
 *   /settings, /allowances, /push, /data  see shared/api/settings.ts  [settings_pwa]
 */

import type {
  AbsenceKind,
  AllowanceRule,
  DayOverride,
  DayTotals,
  DisplayPrefs,
  Instant,
  LocalDate,
  PayPeriodConfig,
  ReminderKind,
  TagColor,
  WeekSchedule,
  WeekStart,
} from "../domain";

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    fields?: Record<string, string>;
  };
}

export interface PublicConfigDto {
  turnstileSiteKey: string | null;
  /** Web Push application server key (base64url); null if push is not configured. */
  vapidPublicKey: string | null;
}

export interface SettingsDto {
  timeZone: string;
  weekStartsOn: WeekStart;
  rolloverHour: number;
  maxSessionMinutes: number;
  schedule: WeekSchedule;
  payPeriod: PayPeriodConfig;
  askReasonWhenEarly: boolean;
  display: DisplayPrefs;
  reminders: Record<ReminderKind, boolean>;
  quietHours: { start: string; end: string };
  /** Reminders paused until this date (inclusive). */
  pausedUntil: LocalDate | null;
  /** First date counted in balances. */
  trackingSince: LocalDate;
  /** Last time the app was opened (before this request). */
  lastActiveAt: Instant | null;
  onboardedAt: Instant | null;
}

export interface AllowanceDto extends AllowanceRule {
  sortOrder: number;
  archived: boolean;
}

export interface TagDto {
  id: string;
  name: string;
  color: TagColor;
  /** Font Awesome Free solid icon name. */
  icon: string;
  builtin: "lunch" | null;
  sortOrder: number;
  archived: boolean;
}

export interface UserDto {
  id: string;
  email: string;
  name: string;
}

export interface MeDto {
  user: UserDto;
  settings: SettingsDto;
  /** Active (non-archived) allowances; the Lunch one has builtin "lunch". */
  allowances: AllowanceDto[];
}

export type RowSourceDto = "punch" | "backdated" | "late" | "manual" | "review" | "edit";

export interface SegmentDto {
  id: string;
  start: Instant;
  end: Instant | null;
  startZone: string;
  endZone: string | null;
  source: RowSourceDto;
  edited: boolean;
  originalStart: Instant | null;
  originalEnd: Instant | null;
  /** Closed automatically at zero; the day needs review until confirmed. */
  needsReview: boolean;
}

export interface AbsenceDto {
  id: string;
  kind: AbsenceKind;
  start: Instant;
  end: Instant | null;
  tagId: string | null;
  note: string | null;
  allowanceId: string | null;
  source: RowSourceDto;
  edited: boolean;
  originalStart: Instant | null;
  originalEnd: Instant | null;
}

/**
 * One work date. Returned for every date asked for, including dates with
 * no punches (`exists: false`, target from the schedule and any override),
 * so a range is always complete. `totals` is computeDay at `computedAt`;
 * the browser recomputes live from the same data (toWorkDay + computeDay).
 */
export interface WorkDayDto {
  date: LocalDate;
  exists: boolean;
  timeZone: string;
  /** Scheduled target snapshot (before override), minutes. */
  targetMinutes: number;
  allowances: AllowanceRule[];
  segments: SegmentDto[];
  absences: AbsenceDto[];
  override: DayOverride | null;
  closedAt: Instant | null;
  shortfallTagId: string | null;
  shortfallNote: string | null;
  manual: boolean;
  /** Any segment or absence carries the edited mark. */
  edited: boolean;
  /** [start, end) of the work day (04:00 to 04:00 in its zone). */
  window: { start: Instant; end: Instant };
  totals: DayTotals;
  computedAt: Instant;
}
