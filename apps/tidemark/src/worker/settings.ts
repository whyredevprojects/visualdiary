/**
 * Per-user settings: created lazily with the defaults from concept.md §4 on
 * first use, in the time zone Cloudflare detects for the request.
 */

import { eq } from "drizzle-orm";
import type { NudgeSettingDto, SettingsDto } from "../shared/api";
import {
  DEFAULT_NUDGES,
  DEFAULT_QUIET_HOURS,
  DEFAULT_ROUTINE,
  DEFAULT_WORKING_DAYS,
  type NudgeKind,
  type Routine,
  type Weekday,
} from "../shared/domain";
import { timeZone as timeZoneSchema } from "../shared/schemas";
import type { Database } from "./db/client";
import { type SettingsRow, settings } from "./db/schema";

export function parseWorkingDays(json: string): Weekday[] {
  try {
    const value: unknown = JSON.parse(json);
    if (Array.isArray(value)) {
      return value
        .filter((d): d is Weekday => Number.isInteger(d) && d >= 1 && d <= 7)
        .sort((a, b) => a - b);
    }
  } catch {
    // fall through to the default
  }
  return [...DEFAULT_WORKING_DAYS];
}

/** A valid IANA zone from Cloudflare's request metadata, else UTC. */
export function detectTimeZone(request: Request): string {
  const cf = (request as Request & { cf?: { timezone?: unknown } }).cf;
  const tz = cf?.timezone;
  if (typeof tz === "string" && timeZoneSchema.safeParse(tz).success) return tz;
  return "UTC";
}

export function defaultSettingsRow(userId: string, timeZone: string, now: number): SettingsRow {
  return {
    userId,
    timeZone,
    workingDays: JSON.stringify(DEFAULT_WORKING_DAYS),
    morningEnabled: DEFAULT_NUDGES.morning.enabled,
    morningTime: DEFAULT_NUDGES.morning.time,
    eveningEnabled: DEFAULT_NUDGES.evening.enabled,
    eveningTime: DEFAULT_NUDGES.evening.time,
    weeklyEnabled: DEFAULT_NUDGES.weekly.enabled,
    weeklyTime: DEFAULT_NUDGES.weekly.time,
    monthlyEnabled: DEFAULT_NUDGES.monthly.enabled,
    monthlyTime: DEFAULT_NUDGES.monthly.time,
    morningRoutine: DEFAULT_ROUTINE.morning,
    eveningRoutine: DEFAULT_ROUTINE.evening,
    weeklyRoutine: DEFAULT_ROUTINE.weekly,
    monthlyRoutine: DEFAULT_ROUTINE.monthly,
    followUpEnabled: true,
    quietStart: DEFAULT_QUIET_HOURS.start,
    quietEnd: DEFAULT_QUIET_HOURS.end,
    pausedUntil: null,
    autoPaused: false,
    lastActiveAt: null,
    quietResetAt: null,
    lastPushTestAt: null,
    onboardedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

/** Loads the user's settings, creating the defaults on first use. */
export async function ensureSettings(
  db: Database,
  userId: string,
  request: Request,
): Promise<SettingsRow> {
  const existing = await db.select().from(settings).where(eq(settings.userId, userId)).get();
  if (existing) return existing;
  const row = defaultSettingsRow(userId, detectTimeZone(request), Date.now());
  await db.insert(settings).values(row).onConflictDoNothing();
  return (await db.select().from(settings).where(eq(settings.userId, userId)).get()) ?? row;
}

/**
 * True unless the browser says the request came from another site.
 *
 * Every app on deskdrawer.work shares one session cookie, and SameSite=Lax
 * sends it on requests between sibling apps too (`Sec-Fetch-Site:
 * same-site`). `sameOriginOnly` refuses such non-GET requests; GET handlers
 * call this before writing anything, so a page on another app (or another
 * site) can't change state by loading a Tidemark URL. A missing header
 * (non-browser clients, the tests) or `none` (a typed URL) counts as ours.
 */
export function fromOwnPages(request: Request): boolean {
  const site = request.headers.get("Sec-Fetch-Site");
  return !site || site === "same-origin" || site === "none";
}

/**
 * Settings for a GET handler: `ensureSettings` for requests from Tidemark's
 * own pages; for anything else the stored row, or the defaults without
 * storing them.
 */
export async function readSettings(
  db: Database,
  userId: string,
  request: Request,
): Promise<SettingsRow> {
  if (fromOwnPages(request)) return ensureSettings(db, userId, request);
  const existing = await db.select().from(settings).where(eq(settings.userId, userId)).get();
  return existing ?? defaultSettingsRow(userId, detectTimeZone(request), Date.now());
}

/**
 * Records that the user opened the app, which also lifts an automatic pause.
 * Lifting it restarts the going-quiet count (quietResetAt), so the next
 * nudge isn't another "We'll go quiet" (concept.md §4). Only for requests
 * from Tidemark's own pages (see `fromOwnPages`).
 */
export async function touchActive(
  db: Database,
  row: SettingsRow,
  request: Request,
): Promise<SettingsRow> {
  if (!fromOwnPages(request)) return row;
  const now = Date.now();
  const changes = {
    lastActiveAt: now,
    autoPaused: false,
    ...(row.autoPaused ? { quietResetAt: now } : {}),
  };
  await db.update(settings).set(changes).where(eq(settings.userId, row.userId));
  return { ...row, ...changes };
}

export function nudgeSettings(row: SettingsRow): Record<NudgeKind, NudgeSettingDto> {
  return {
    morning: { enabled: row.morningEnabled, time: row.morningTime },
    evening: { enabled: row.eveningEnabled, time: row.eveningTime },
    weekly: { enabled: row.weeklyEnabled, time: row.weeklyTime },
    monthly: { enabled: row.monthlyEnabled, time: row.monthlyTime },
  };
}

/** Which reflection points are part of the routine (false: only when the person chooses). */
export function routineOf(row: SettingsRow): Routine {
  return {
    morning: row.morningRoutine,
    evening: row.eveningRoutine,
    weekly: row.weeklyRoutine,
    monthly: row.monthlyRoutine,
  };
}

export function toSettingsDto(row: SettingsRow): SettingsDto {
  return {
    timeZone: row.timeZone,
    workingDays: parseWorkingDays(row.workingDays),
    nudges: nudgeSettings(row),
    routine: routineOf(row),
    followUpEnabled: row.followUpEnabled,
    quietHours: { start: row.quietStart, end: row.quietEnd },
    pausedUntil: row.pausedUntil,
    autoPaused: row.autoPaused,
    onboardedAt: row.onboardedAt,
  };
}
