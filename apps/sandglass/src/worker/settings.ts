/**
 * Per-user settings, created lazily on first use with the defaults from
 * concept §4 (and §8), in the zone Cloudflare detects for the request. The
 * first use also seeds the starter tags and the Lunch allowance, so every
 * user always has them. Features read settings through
 * `ensureSettings` / `toSettingsDto` / `settingsContext` and never parse
 * the JSON columns themselves.
 */

import { and, asc, eq, isNull } from "drizzle-orm";
import type { AllowanceDto, SettingsDto } from "../shared/api";
import {
  type AllowanceRule,
  DEFAULT_DISPLAY,
  DEFAULT_LUNCH_ALLOWANCE,
  DEFAULT_MAX_SESSION_MINUTES,
  DEFAULT_PAY_PERIOD,
  DEFAULT_QUIET_HOURS,
  DEFAULT_REMINDERS,
  DEFAULT_ROLLOVER_HOUR,
  DEFAULT_SCHEDULE,
  DEFAULT_WEEK_START,
  type DisplayPrefs,
  type Instant,
  type PayPeriodConfig,
  REMINDER_KINDS,
  type ReminderKind,
  STARTER_TAGS,
  type Weekday,
  type WeekSchedule,
  workDateOf,
} from "../shared/domain";
import { timeZone as timeZoneSchema, weekday, weekSchedule } from "../shared/schemas/common";
import type { Database } from "./db/client";
import { type AllowanceRow, allowances, type SettingsRow, settings, tags } from "./db/schema";
import { newId } from "./lib/ids";

/** A valid IANA zone from Cloudflare's request metadata, else UTC. */
export function detectTimeZone(request: Request): string {
  const cf = (request as Request & { cf?: { timezone?: unknown } }).cf;
  const tz = cf?.timezone;
  if (typeof tz === "string" && timeZoneSchema.safeParse(tz).success) return tz;
  return "UTC";
}

function parseJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function parseSchedule(json: string): WeekSchedule {
  const parsed = weekSchedule.safeParse(parseJson(json));
  return parsed.success ? parsed.data : DEFAULT_SCHEDULE;
}

export function parseReminders(json: string): Record<ReminderKind, boolean> {
  const value = parseJson(json);
  const out = { ...DEFAULT_REMINDERS };
  if (value && typeof value === "object") {
    for (const kind of REMINDER_KINDS) {
      const v = (value as Record<string, unknown>)[kind];
      if (typeof v === "boolean") out[kind] = v;
    }
  }
  return out;
}

export function parseWeekdays(json: string): Weekday[] {
  const value = parseJson(json);
  if (!Array.isArray(value)) return [];
  return value.flatMap((d) => {
    const parsed = weekday.safeParse(d);
    return parsed.success ? [parsed.data] : [];
  });
}

export function defaultSettingsRow(userId: string, timeZone: string, now: Instant): SettingsRow {
  return {
    userId,
    timeZone,
    weekStartsOn: DEFAULT_WEEK_START,
    rolloverHour: DEFAULT_ROLLOVER_HOUR,
    maxSessionMinutes: DEFAULT_MAX_SESSION_MINUTES,
    schedule: JSON.stringify(DEFAULT_SCHEDULE),
    payPeriodKind: DEFAULT_PAY_PERIOD.kind,
    payPeriodAnchor: DEFAULT_PAY_PERIOD.anchor,
    paydayOffsetDays: DEFAULT_PAY_PERIOD.paydayOffsetDays,
    askReasonWhenEarly: true,
    hoursFormat: DEFAULT_DISPLAY.hoursFormat,
    decimalPlaces: DEFAULT_DISPLAY.decimalPlaces,
    clockFormat: DEFAULT_DISPLAY.clockFormat,
    rounding: DEFAULT_DISPLAY.rounding,
    countdownSeconds: DEFAULT_DISPLAY.countdownSeconds,
    showEvenTime: DEFAULT_DISPLAY.showEvenTime,
    celebrations: DEFAULT_DISPLAY.celebrations,
    reminders: JSON.stringify(DEFAULT_REMINDERS),
    quietStart: DEFAULT_QUIET_HOURS.start,
    quietEnd: DEFAULT_QUIET_HOURS.end,
    pausedUntil: null,
    trackingSince: workDateOf(now, timeZone, DEFAULT_ROLLOVER_HOUR),
    lastActiveAt: null,
    lastPushTestAt: null,
    onboardedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Loads the user's settings, creating the defaults on first use. Whichever
 * request wins the settings insert also seeds the starter tags and the
 * Lunch allowance (bound to the Lunch tag), so concurrent first requests
 * never seed twice.
 */
export async function ensureSettings(
  db: Database,
  userId: string,
  request: Request,
): Promise<SettingsRow> {
  const existing = await db.select().from(settings).where(eq(settings.userId, userId)).get();
  if (existing) return existing;
  const now = Date.now();
  const row = defaultSettingsRow(userId, detectTimeZone(request), now);
  const won = await db
    .insert(settings)
    .values(row)
    .onConflictDoNothing()
    .returning({ userId: settings.userId })
    .get();
  if (won) await seedUserData(db, userId, now);
  return (await db.select().from(settings).where(eq(settings.userId, userId)).get()) ?? row;
}

/** Starter tags (concept §3 "Tags") and the Lunch allowance. */
async function seedUserData(db: Database, userId: string, now: Instant): Promise<void> {
  const tagRows = STARTER_TAGS.map((t, i) => ({
    id: newId(),
    userId,
    name: t.name,
    color: t.color,
    icon: t.icon,
    builtin: t.builtin,
    sortOrder: i,
    archivedAt: null,
    mergedInto: null,
    createdAt: now,
    updatedAt: now,
  }));
  await db.batch([
    db.insert(tags).values(tagRows).onConflictDoNothing(),
    db
      .insert(allowances)
      .values({
        id: newId(),
        userId,
        name: DEFAULT_LUNCH_ALLOWANCE.name,
        minutes: DEFAULT_LUNCH_ALLOWANCE.minutes,
        usesPerDay: DEFAULT_LUNCH_ALLOWANCE.usesPerDay,
        weekdays: JSON.stringify(DEFAULT_LUNCH_ALLOWANCE.weekdays),
        tagId: tagRows.find((t) => t.builtin === "lunch")?.id ?? null,
        builtin: "lunch",
        sortOrder: 0,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing(),
  ]);
}

/**
 * True unless the browser says the request came from another site.
 *
 * Every app on deskdrawer.work shares one session cookie, and SameSite=Lax
 * sends it on requests between sibling apps too (`Sec-Fetch-Site:
 * same-site`). `sameOriginOnly` refuses such non-GET requests; GET handlers
 * check this before writing anything, so a page on another app (or another
 * site) can't change state by loading a Sandglass URL. A missing header
 * (non-browser clients, the tests) or `none` (a typed URL) counts as ours.
 */
export function fromOwnPages(request: Request): boolean {
  const site = request.headers.get("Sec-Fetch-Site");
  return !site || site === "same-origin" || site === "none";
}

/**
 * Settings for a GET handler: `ensureSettings` (which also seeds the starter
 * tags) for requests from Sandglass's own pages; for anything else the
 * stored row, or the defaults without storing anything.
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
 * Records that the user opened the app (only for requests from Sandglass's
 * own pages, see `fromOwnPages`); returns the row as it was before.
 */
export async function touchActive(
  db: Database,
  row: SettingsRow,
  request: Request,
): Promise<SettingsRow> {
  if (!fromOwnPages(request)) return row;
  await db
    .update(settings)
    .set({ lastActiveAt: Date.now() })
    .where(eq(settings.userId, row.userId));
  return row;
}

export function payPeriodOf(row: SettingsRow): PayPeriodConfig {
  return {
    kind: row.payPeriodKind,
    anchor: row.payPeriodAnchor,
    paydayOffsetDays: row.paydayOffsetDays,
  };
}

export function displayOf(row: SettingsRow): DisplayPrefs {
  return {
    hoursFormat: row.hoursFormat,
    decimalPlaces: row.decimalPlaces,
    clockFormat: row.clockFormat,
    rounding: row.rounding,
    countdownSeconds: row.countdownSeconds,
    showEvenTime: row.showEvenTime,
    celebrations: row.celebrations,
  };
}

export function toSettingsDto(row: SettingsRow): SettingsDto {
  return {
    timeZone: row.timeZone,
    weekStartsOn: row.weekStartsOn,
    rolloverHour: row.rolloverHour,
    maxSessionMinutes: row.maxSessionMinutes,
    schedule: parseSchedule(row.schedule),
    payPeriod: payPeriodOf(row),
    askReasonWhenEarly: row.askReasonWhenEarly,
    display: displayOf(row),
    reminders: parseReminders(row.reminders),
    quietHours: { start: row.quietStart, end: row.quietEnd },
    pausedUntil: row.pausedUntil,
    trackingSince: row.trackingSince,
    lastActiveAt: row.lastActiveAt,
    onboardedAt: row.onboardedAt,
  };
}

export function toAllowanceRule(row: AllowanceRow): AllowanceRule {
  return {
    id: row.id,
    builtin: row.builtin ?? null,
    name: row.name,
    minutes: row.minutes,
    usesPerDay: row.usesPerDay,
    weekdays: parseWeekdays(row.weekdays),
    tagId: row.tagId,
  };
}

export function toAllowanceDto(row: AllowanceRow): AllowanceDto {
  return { ...toAllowanceRule(row), sortOrder: row.sortOrder, archived: row.archivedAt !== null };
}

/** The user's active allowances (the source for each new work day's snapshot). */
export async function activeAllowances(db: Database, userId: string): Promise<AllowanceRow[]> {
  return db
    .select()
    .from(allowances)
    .where(and(eq(allowances.userId, userId), isNull(allowances.archivedAt)))
    .orderBy(asc(allowances.sortOrder), asc(allowances.createdAt))
    .all();
}

/** Everything day arithmetic needs from settings, parsed once. */
export interface SettingsContext {
  userId: string;
  timeZone: string;
  rolloverHour: number;
  maxSessionMinutes: number;
  schedule: WeekSchedule;
  trackingSince: string;
}

export function settingsContext(row: SettingsRow): SettingsContext {
  return {
    userId: row.userId,
    timeZone: row.timeZone,
    rolloverHour: row.rolloverHour,
    maxSessionMinutes: row.maxSessionMinutes,
    schedule: parseSchedule(row.schedule),
    trackingSince: row.trackingSince,
  };
}
