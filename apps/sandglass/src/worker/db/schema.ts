/**
 * Sandglass's own D1 database (binding DB): the full model of concept §2.
 *
 * Users live in the central accounts service (the ACCOUNTS binding), so
 * `user_id` columns reference them by value only: no foreign key is possible
 * across databases. Every table carries user_id, is indexed by it, and every
 * query is scoped by it, so other users' rows are unreachable by
 * construction. Foreign keys inside this database are real.
 *
 * Instants are integer milliseconds since the epoch (UTC) plus the IANA
 * zone in force when they were punched; dates are local "YYYY-MM-DD" work
 * dates (04:00 rollover); durations and targets are whole minutes.
 */

import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type {
  AbsenceKind,
  ClockFormat,
  HoursFormat,
  OverrideType,
  PayPeriodKind,
  ReminderKind,
  RoundingStep,
  TagColor,
  WeekStart,
} from "../../shared/domain";

const timestamp = (name: string) => integer(name).notNull();
const bool = (name: string) => integer(name, { mode: "boolean" }).notNull();

/* ── Settings ─────────────────────────────────────────────────────────── */

export const settings = sqliteTable("settings", {
  userId: text("user_id").primaryKey(),
  timeZone: text("time_zone").notNull(),
  weekStartsOn: integer("week_starts_on").$type<WeekStart>().notNull(),
  rolloverHour: integer("rollover_hour").notNull(),
  maxSessionMinutes: integer("max_session_minutes").notNull(),
  /** JSON WeekSchedule: 7 × { targetMinutes, start }, Monday first. */
  schedule: text("schedule").notNull(),
  payPeriodKind: text("pay_period_kind").$type<PayPeriodKind>().notNull(),
  /** A date that starts a pay period (weekly/biweekly). */
  payPeriodAnchor: text("pay_period_anchor").notNull(),
  paydayOffsetDays: integer("payday_offset_days").notNull(),
  askReasonWhenEarly: bool("ask_reason_when_early"),
  hoursFormat: text("hours_format").$type<HoursFormat>().notNull(),
  decimalPlaces: integer("decimal_places").notNull(),
  clockFormat: text("clock_format").$type<ClockFormat>().notNull(),
  rounding: integer("rounding").$type<RoundingStep>().notNull(),
  countdownSeconds: bool("countdown_seconds"),
  showEvenTime: bool("show_even_time"),
  celebrations: bool("celebrations"),
  /** JSON Record<ReminderKind, boolean>. */
  reminders: text("reminders").notNull(),
  quietStart: text("quiet_start").notNull(),
  quietEnd: text("quiet_end").notNull(),
  /** Reminders paused until this local date (inclusive), e.g. during leave. */
  pausedUntil: text("paused_until"),
  /** First work date counted in balances (days before it are ignored). */
  trackingSince: text("tracking_since").notNull(),
  /** The last time the app was open (a "When did you leave?" answer). */
  lastActiveAt: integer("last_active_at"),
  /** The last POST /push/test, to throttle test notifications. */
  lastPushTestAt: integer("last_push_test_at"),
  onboardedAt: integer("onboarded_at"),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at"),
});

/* ── Tags and allowances ──────────────────────────────────────────────── */

export const tags = sqliteTable(
  "tags",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    color: text("color").$type<TagColor>().notNull(),
    icon: text("icon").notNull(),
    /** "lunch" for the built-in Lunch tag (renamable, not deletable). */
    builtin: text("builtin").$type<"lunch">(),
    sortOrder: integer("sort_order").notNull(),
    /** Archived tags stay in history and stats but leave the chip row. */
    archivedAt: integer("archived_at"),
    /** When merged into another tag: that tag's id (rows are repointed). */
    mergedInto: text("merged_into"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [
    index("tags_user_idx").on(t.userId, t.sortOrder),
    uniqueIndex("tags_user_builtin_uq").on(t.userId, t.builtin),
  ],
);

export const allowances = sqliteTable(
  "allowances",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    minutes: integer("minutes").notNull(),
    usesPerDay: integer("uses_per_day").notNull(),
    /** JSON array of ISO weekdays, e.g. [1,2,3,4]. */
    weekdays: text("weekdays").notNull(),
    tagId: text("tag_id").references(() => tags.id, { onDelete: "set null" }),
    builtin: text("builtin").$type<"lunch">(),
    sortOrder: integer("sort_order").notNull(),
    archivedAt: integer("archived_at"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [
    index("allowances_user_idx").on(t.userId),
    uniqueIndex("allowances_user_builtin_uq").on(t.userId, t.builtin),
    check("allowances_minutes_ck", sql`${t.minutes} >= 0 AND ${t.usesPerDay} >= 0`),
  ],
);

/* ── Work days, segments, absences ────────────────────────────────────── */

export const workDays = sqliteTable(
  "work_days",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    date: text("date").notNull(),
    /** Zone of the first punch; wall-clock times display in it. */
    timeZone: text("time_zone").notNull(),
    /** Scheduled target snapshotted at creation (minutes, before overrides). */
    targetMinutes: integer("target_minutes").notNull(),
    /** JSON AllowanceRule[] snapshotted at creation (those applying that weekday). */
    allowances: text("allowances").notNull(),
    /** "Done for today"; cleared by clocking in again. */
    closedAt: integer("closed_at"),
    shortfallTagId: text("shortfall_tag_id").references(() => tags.id, { onDelete: "set null" }),
    shortfallNote: text("shortfall_note"),
    /** Created by hand (History "add a missed day"), not by a punch. */
    manual: bool("manual"),
    /** When the zero celebration ran (once per day, any device). */
    celebratedAt: integer("celebrated_at"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [uniqueIndex("work_days_user_date_uq").on(t.userId, t.date)],
);

/** How a segment or absence came to be; anything but "punch" shows the edited mark. */
export type RowSource = "punch" | "backdated" | "late" | "manual" | "review" | "edit";

export const segments = sqliteTable(
  "segments",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    workDayId: text("work_day_id")
      .notNull()
      .references(() => workDays.id, { onDelete: "cascade" }),
    startAt: integer("start_at").notNull(),
    /** Null while clocked in. */
    endAt: integer("end_at"),
    startZone: text("start_zone").notNull(),
    endZone: text("end_zone"),
    source: text("source").$type<RowSource>().notNull(),
    /** Edited or hand-entered rows keep their original values (official record). */
    edited: bool("edited"),
    originalStartAt: integer("original_start_at"),
    originalEndAt: integer("original_end_at"),
    /**
     * Closed automatically, not by the user: a forgotten clock-out ended at
     * the moment the countdown hit zero so a new day could start. The day
     * still needs review until the user confirms or edits the end.
     */
    needsReview: integer("needs_review", { mode: "boolean" }).notNull().default(false),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [
    index("segments_day_idx").on(t.userId, t.workDayId, t.startAt),
    index("segments_user_start_idx").on(t.userId, t.startAt),
    // At most one open segment per user; also the "who is clocked in" lookup.
    uniqueIndex("segments_user_open_uq").on(t.userId).where(sql`${t.endAt} IS NULL`),
    check("segments_order_ck", sql`${t.endAt} IS NULL OR ${t.endAt} >= ${t.startAt}`),
  ],
);

export const absences = sqliteTable(
  "absences",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    workDayId: text("work_day_id")
      .notNull()
      .references(() => workDays.id, { onDelete: "cascade" }),
    kind: text("kind").$type<AbsenceKind>().notNull(),
    startAt: integer("start_at").notNull(),
    /** Null while away. */
    endAt: integer("end_at"),
    tagId: text("tag_id").references(() => tags.id, { onDelete: "set null" }),
    note: text("note"),
    /** The allowance this absence draws on (decided when it starts). */
    allowanceId: text("allowance_id"),
    source: text("source").$type<RowSource>().notNull(),
    edited: bool("edited"),
    originalStartAt: integer("original_start_at"),
    originalEndAt: integer("original_end_at"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [
    index("absences_day_idx").on(t.userId, t.workDayId, t.startAt),
    index("absences_user_tag_idx").on(t.userId, t.tagId),
    uniqueIndex("absences_user_open_uq").on(t.userId).where(sql`${t.endAt} IS NULL`),
    check("absences_order_ck", sql`${t.endAt} IS NULL OR ${t.endAt} >= ${t.startAt}`),
  ],
);

/** Holiday, PTO, sick or a custom target for one date; may exist before any work day. */
export const dayOverrides = sqliteTable(
  "day_overrides",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    date: text("date").notNull(),
    type: text("type").$type<OverrideType>().notNull(),
    /** Minutes; null keeps the scheduled target (PTO, sick). */
    targetMinutes: integer("target_minutes"),
    creditedMinutes: integer("credited_minutes").notNull(),
    note: text("note"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [uniqueIndex("day_overrides_user_date_uq").on(t.userId, t.date)],
);

/** "Mark as submitted": the only thing stored per pay period. */
export const payPeriodSubmissions = sqliteTable(
  "pay_period_submissions",
  {
    userId: text("user_id").notNull(),
    /** The period's first day (its key). */
    periodStart: text("period_start").notNull(),
    periodEnd: text("period_end").notNull(),
    submittedAt: timestamp("submitted_at"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.periodStart] })],
);

/* ── Punch idempotency and undo ───────────────────────────────────────── */

export type PunchAction =
  | "clock_in"
  | "lunch"
  | "step_out"
  | "back"
  | "done"
  | "resolve_review"
  | "undo";

/**
 * Every punch carries a client-generated id, so a retried or queued request
 * is applied once: a second request with the same (user_id, client_id)
 * returns the stored result. `effect` records what the punch changed, which
 * is what Undo reverses.
 */
export const punchLog = sqliteTable(
  "punch_log",
  {
    userId: text("user_id").notNull(),
    clientId: text("client_id").notNull(),
    action: text("action").$type<PunchAction>().notNull(),
    /** The device's time for the punch. */
    deviceAt: integer("device_at").notNull(),
    /** The server's receipt time. */
    receivedAt: integer("received_at").notNull(),
    workDate: text("work_date"),
    /** JSON: the rows this punch created/closed, for undo and replay. */
    effect: text("effect").notNull(),
    undoneAt: integer("undone_at"),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.clientId] }),
    index("punch_log_user_received_idx").on(t.userId, t.receivedAt),
  ],
);

/* ── Push and reminders ───────────────────────────────────────────────── */

export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    label: text("label").notNull(),
    failureCount: integer("failure_count").notNull().default(0),
    backoffUntil: integer("backoff_until"),
    lastSuccessAt: integer("last_success_at"),
    createdAt: timestamp("created_at"),
  },
  (t) => [
    uniqueIndex("push_subscriptions_endpoint_uq").on(t.endpoint),
    index("push_subscriptions_user_idx").on(t.userId),
  ],
);

/**
 * Per-user reminder bookkeeping: the cron (every minute) reads only users
 * whose `next_at` is due, so a run with nothing to do is one indexed query.
 * Recomputed whenever punches or settings change.
 */
export const reminderState = sqliteTable(
  "reminder_state",
  {
    userId: text("user_id").primaryKey(),
    /** The next instant any reminder could be due; null when none is pending. */
    nextAt: integer("next_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [index("reminder_state_next_idx").on(t.nextAt)],
);

/** Reminders already sent: (kind, key) is sent at most once (key: e.g. a date). */
export const reminderLog = sqliteTable(
  "reminder_log",
  {
    userId: text("user_id").notNull(),
    kind: text("kind").$type<ReminderKind>().notNull(),
    key: text("key").notNull(),
    sentAt: timestamp("sent_at"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind, t.key] })],
);

/** Celebrations fire once per day, week or period, on any device (theming.md §3.5). */
export const milestones = sqliteTable(
  "milestones",
  {
    userId: text("user_id").notNull(),
    kind: text("kind").$type<"day" | "week" | "period">().notNull(),
    key: text("key").notNull(),
    at: timestamp("at"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind, t.key] })],
);

export type SettingsRow = typeof settings.$inferSelect;
export type TagRow = typeof tags.$inferSelect;
export type AllowanceRow = typeof allowances.$inferSelect;
export type WorkDayRow = typeof workDays.$inferSelect;
export type SegmentRow = typeof segments.$inferSelect;
export type AbsenceRow = typeof absences.$inferSelect;
export type DayOverrideRow = typeof dayOverrides.$inferSelect;
export type PayPeriodSubmissionRow = typeof payPeriodSubmissions.$inferSelect;
export type PunchLogRow = typeof punchLog.$inferSelect;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type ReminderStateRow = typeof reminderState.$inferSelect;
