/**
 * Tidemark's own D1 database (binding DB).
 *
 * Users live in the central accounts service (the ACCOUNTS binding), so
 * `user_id` columns reference them by value only: no foreign key is possible
 * across databases. Every table is indexed by user_id and every query is scoped by
 * it, so other users' rows are unreachable by construction.
 *
 * Timestamps are integer milliseconds since the epoch; dates are local
 * "YYYY-MM-DD" strings in the user's stored time zone.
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
  CheckinOutcome,
  CoachErrorKind,
  SafetyLevel,
  ThemeKind,
  WithinControl,
} from "../../shared/coach";
import type {
  CoachTier,
  CoachTouchpoint,
  EntryStatus,
  EntryType,
  IntentionOutcome,
  MorningForm,
  PeriodType,
} from "../../shared/domain";

const timestamp = (name: string) => integer(name).notNull();
const bool = (name: string) => integer(name, { mode: "boolean" }).notNull();

export const settings = sqliteTable("settings", {
  userId: text("user_id").primaryKey(),
  timeZone: text("time_zone").notNull(),
  /** JSON array of ISO weekdays, e.g. [1,2,3,4,5]. */
  workingDays: text("working_days").notNull(),
  morningEnabled: bool("morning_enabled"),
  morningTime: text("morning_time").notNull(),
  eveningEnabled: bool("evening_enabled"),
  eveningTime: text("evening_time").notNull(),
  weeklyEnabled: bool("weekly_enabled"),
  weeklyTime: text("weekly_time").notNull(),
  monthlyEnabled: bool("monthly_enabled"),
  monthlyTime: text("monthly_time").notNull(),
  /** Part of the routine (concept.md §4); false means "only when I choose". */
  morningRoutine: integer("morning_routine", { mode: "boolean" }).notNull().default(true),
  eveningRoutine: integer("evening_routine", { mode: "boolean" }).notNull().default(true),
  weeklyRoutine: integer("weekly_routine", { mode: "boolean" }).notNull().default(true),
  monthlyRoutine: integer("monthly_routine", { mode: "boolean" }).notNull().default(true),
  followUpEnabled: bool("follow_up_enabled"),
  quietStart: text("quiet_start").notNull(),
  quietEnd: text("quiet_end").notNull(),
  pausedUntil: text("paused_until"),
  autoPaused: bool("auto_paused"),
  lastActiveAt: integer("last_active_at"),
  /**
   * When the going-quiet count last started afresh: the app was opened while
   * auto-paused, or a device subscribed to push. Silent days are counted
   * from the latest of this, the last entry and sign-up.
   */
  quietResetAt: integer("quiet_reset_at"),
  /** The last POST /push/test, to throttle test notifications. */
  lastPushTestAt: integer("last_push_test_at"),
  onboardedAt: integer("onboarded_at"),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at"),
});

export const entries = sqliteTable(
  "entries",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    date: text("date").notNull(),
    type: text("type").$type<EntryType>().notNull(),
    form: text("form").$type<MorningForm>(),
    wentWell: text("went_well").notNull(),
    didntGo: text("didnt_go").notNull(),
    doDifferently: text("do_differently").notNull(),
    intentionOutcome: text("intention_outcome").$type<IntentionOutcome>(),
    feel: integer("feel"),
    status: text("status").$type<EntryStatus>().notNull(),
    backfilled: bool("backfilled"),
    private: bool("private"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
    completedAt: integer("completed_at"),
  },
  (t) => [
    uniqueIndex("entries_user_date_type_idx").on(t.userId, t.date, t.type),
    check("entries_type_check", sql`${t.type} in ('morning', 'evening')`),
    check("entries_status_check", sql`${t.status} in ('draft', 'done')`),
    check("entries_feel_check", sql`${t.feel} is null or ${t.feel} between 1 and 5`),
  ],
);

export const reviews = sqliteTable(
  "reviews",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    periodType: text("period_type").$type<PeriodType>().notNull(),
    periodKey: text("period_key").notNull(),
    /** JSON array of the four answers. */
    answers: text("answers").notNull(),
    status: text("status").$type<EntryStatus>().notNull(),
    private: bool("private"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
    completedAt: integer("completed_at"),
  },
  (t) => [
    uniqueIndex("reviews_user_period_idx").on(t.userId, t.periodType, t.periodKey),
    check("reviews_type_check", sql`${t.periodType} in ('week', 'month')`),
  ],
);

/**
 * Review periods the user skipped from Today ("not this one"): no card, no
 * nudge. Separate from `reviews` so a skip never creates or touches a review
 * (the Journal, exports and the coach only see real reviews), and the review
 * can still be written later. A skip also covers older open periods of the
 * same kind; the next period is unaffected.
 */
export const reviewSkips = sqliteTable(
  "review_skips",
  {
    userId: text("user_id").notNull(),
    periodType: text("period_type").$type<PeriodType>().notNull(),
    periodKey: text("period_key").notNull(),
    createdAt: timestamp("created_at"),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.periodType, t.periodKey] }),
    check("review_skips_type_check", sql`${t.periodType} in ('week', 'month')`),
  ],
);

export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    label: text("label").notNull(),
    createdAt: timestamp("created_at"),
    lastSuccessAt: integer("last_success_at"),
    failureCount: integer("failure_count").notNull().default(0),
    /** The push service asked us to back off (429/503 Retry-After): skip until then. */
    backoffUntil: integer("backoff_until"),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

/**
 * One row per nudge actually attempted. The unique key makes sending
 * idempotent (insert first, send only if the insert won), caps follow-ups
 * and repeats at one, and lets going-quiet logic see what was sent.
 */
export const nudgeLog = sqliteTable(
  "nudge_log",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    /** morning | evening | weekly | monthly | follow_up | review_repeat | going_quiet */
    kind: text("kind").notNull(),
    /** A date, period key, or "<kind>:<key>" for follow-ups and repeats. */
    targetKey: text("target_key").notNull(),
    channel: text("channel").notNull().default("push"),
    sentAt: timestamp("sent_at"),
    delivered: integer("delivered").notNull().default(0),
  },
  (t) => [
    uniqueIndex("nudge_log_user_kind_target_idx").on(t.userId, t.kind, t.targetKey),
    index("nudge_log_user_sent_idx").on(t.userId, t.sentAt),
  ],
);

export const coachCredentials = sqliteTable("coach_credentials", {
  userId: text("user_id").primaryKey(),
  /** AES-256-GCM ciphertext (base64url), or null when no key is stored. */
  ciphertext: text("ciphertext"),
  iv: text("iv"),
  keyVersion: integer("key_version"),
  keyHint: text("key_hint"),
  enabled: bool("enabled"),
  tier: text("tier").$type<CoachTier>().notNull(),
  morning: bool("tp_morning"),
  evening: bool("tp_evening"),
  weekly: bool("tp_weekly"),
  monthly: bool("tp_monthly"),
  profile: text("profile").notNull().default(""),
  pausedReason: text("paused_reason").$type<CoachErrorKind>(),
  lastValidatedAt: integer("last_validated_at"),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at"),
});

export const coachNotes = sqliteTable(
  "coach_notes",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    touchpoint: text("touchpoint").$type<CoachTouchpoint>().notNull(),
    targetKind: text("target_kind").$type<"entry" | "review">().notNull(),
    /** "2026-11-30:evening" or "week:2026-W49" / "month:2026-11". */
    targetKey: text("target_key").notNull(),
    /** The entry date, or the first day of the period, for date lookups. */
    targetDate: text("target_date").notNull(),
    promptVersion: text("prompt_version").notNull(),
    model: text("model").notNull(),
    inputHash: text("input_hash").notNull(),
    /** pending while the provider call runs; ok once stored. */
    status: text("status").$type<"pending" | "ok">().notNull(),
    output: text("output"),
    sentText: text("sent_text").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    /** JSON map of experiment aliases ("x1") to experiment ids. */
    experimentIds: text("experiment_ids").notNull().default("{}"),
    createdAt: timestamp("created_at"),
  },
  (t) => [
    uniqueIndex("coach_notes_user_target_hash_idx").on(t.userId, t.targetKey, t.inputHash),
    index("coach_notes_user_date_idx").on(t.userId, t.targetDate),
    index("coach_notes_user_created_idx").on(t.userId, t.createdAt),
  ],
);

/**
 * What each note's prompt was built from: the entries, reviews and jottings whose
 * text went into `sent_text`. Deleting or hiding one of them deletes every
 * note built from it (§7.2), not only the note that targets it.
 */
export const coachNoteSources = sqliteTable(
  "coach_note_sources",
  {
    noteId: text("note_id")
      .notNull()
      .references(() => coachNotes.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    sourceKind: text("source_kind").$type<"entry" | "review" | "jotting">().notNull(),
    /** entries.id, reviews.id or jottings.id. */
    sourceId: text("source_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.noteId, t.sourceKind, t.sourceId] }),
    index("coach_note_sources_user_source_idx").on(t.userId, t.sourceKind, t.sourceId),
  ],
);

export const experiments = sqliteTable(
  "experiments",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    title: text("title").notNull(),
    plan: text("plan").notNull(),
    why: text("why").notNull(),
    status: text("status").$type<"active" | "done" | "dropped">().notNull(),
    sourceNoteId: text("source_note_id").unique(),
    reviewAfterDays: integer("review_after_days").notNull(),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
    closedAt: integer("closed_at"),
  },
  (t) => [index("experiments_user_idx").on(t.userId, t.status)],
);

export const experimentCheckins = sqliteTable(
  "experiment_checkins",
  {
    experimentId: text("experiment_id")
      .notNull()
      .references(() => experiments.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    date: text("date").notNull(),
    outcome: text("outcome").$type<CheckinOutcome>().notNull(),
    evidence: text("evidence"),
    createdAt: timestamp("created_at"),
  },
  (t) => [
    primaryKey({ columns: [t.experimentId, t.date] }),
    index("experiment_checkins_user_idx").on(t.userId),
  ],
);

export const themes = sqliteTable(
  "themes",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    key: text("key").notNull(),
    label: text("label").notNull(),
    kind: text("kind").$type<ThemeKind>().notNull(),
    withinControl: text("within_control").$type<WithinControl>().notNull(),
    count: integer("count").notNull(),
    firstSeen: text("first_seen").notNull(),
    lastSeen: text("last_seen").notNull(),
    /** JSON array of the most recent dates the theme was seen on. */
    dates: text("dates").notNull(),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [uniqueIndex("themes_user_key_idx").on(t.userId, t.key)],
);

export const memories = sqliteTable(
  "memories",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    kind: text("kind").$type<"weekly" | "monthly">().notNull(),
    periodKey: text("period_key").notNull(),
    text: text("text").notNull(),
    /** Set when an entry it covered was deleted or hidden; excluded from context. */
    stale: bool("stale"),
    editedByUser: bool("edited_by_user"),
    /** The weekly synthesis headline (monthly context uses it). */
    headline: text("headline"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [uniqueIndex("memories_user_period_idx").on(t.userId, t.kind, t.periodKey)],
);

/** The strain counter: dates and a level, never text (§3.2). */
export const safetyEvents = sqliteTable(
  "safety_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    date: text("date").notNull(),
    level: text("level").$type<Exclude<SafetyLevel, "none">>().notNull(),
    touchpoint: text("touchpoint").$type<CoachTouchpoint>().notNull(),
    createdAt: timestamp("created_at"),
  },
  (t) => [index("safety_events_user_date_idx").on(t.userId, t.date)],
);

export const talkToSuggestions = sqliteTable(
  "talk_to_suggestions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    noteId: text("note_id"),
    who: text("who").notNull(),
    themeKey: text("theme_key"),
    shownAt: timestamp("shown_at"),
    response: text("response").$type<"helpful" | "not_now" | "dont_suggest">(),
    respondedAt: integer("responded_at"),
  },
  (t) => [
    index("talk_to_user_shown_idx").on(t.userId, t.shownAt),
    index("talk_to_note_idx").on(t.noteId),
  ],
);

/** Calls and estimated spend per user per local calendar month. */
export const coachUsage = sqliteTable(
  "coach_usage",
  {
    userId: text("user_id").notNull(),
    month: text("month").notNull(),
    calls: integer("calls").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    /** Estimated cost in millionths of a US dollar. */
    costMicros: integer("cost_micros").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.month] })],
);

/**
 * One row per provider call (every attempt, including failed ones), for the
 * rolling 24-hour cap. Holds no content; rows older than two days are pruned.
 */
export const coachCalls = sqliteTable(
  "coach_calls",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    createdAt: timestamp("created_at"),
  },
  (t) => [index("coach_calls_user_created_idx").on(t.userId, t.createdAt)],
);

/**
 * Short timestamped notes made during the day ("jottings"). Raw material for
 * the evening and weekly reflections; never derived from at write time.
 */
export const jottings = sqliteTable(
  "jottings",
  {
    /** Client-generated UUID, so offline saves are idempotent. */
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    /** Journal date at creation (04:00 rollover, settings zone); never recomputed. */
    date: text("date").notNull(),
    /** "HH:MM" wall clock at creation. */
    localTime: text("local_time").notNull(),
    occurredAt: integer("occurred_at").notNull(),
    text: text("text").notNull(),
    private: bool("private"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [index("jottings_user_date_idx").on(t.userId, t.date, t.occurredAt)],
);

export type SettingsRow = typeof settings.$inferSelect;
export type EntryRow = typeof entries.$inferSelect;
export type ReviewRow = typeof reviews.$inferSelect;
export type ReviewSkipRow = typeof reviewSkips.$inferSelect;
export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;
export type CoachCredentialRow = typeof coachCredentials.$inferSelect;
export type CoachNoteRow = typeof coachNotes.$inferSelect;
export type ExperimentRow = typeof experiments.$inferSelect;
export type ThemeRow = typeof themes.$inferSelect;
export type MemoryRow = typeof memories.$inferSelect;
export type JottingRow = typeof jottings.$inferSelect;
