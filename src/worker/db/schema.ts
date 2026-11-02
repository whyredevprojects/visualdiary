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
import type { Sentiment, TeamRole } from "../../shared/domain";

/** Milliseconds since the Unix epoch. */
const timestamp = (name: string) => integer(name).notNull();

/*
 * Authentication tables, owned by better-auth (see src/worker/auth.ts).
 * Object keys must match better-auth's field names; column names are ours.
 * better-auth reads and writes these timestamps as Date objects.
 */
const authTimestamp = (name: string) => integer(name, { mode: "timestamp_ms" }).notNull();

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** better-auth lower-cases emails before storing them. */
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  createdAt: authTimestamp("created_at"),
  updatedAt: authTimestamp("updated_at"),
});

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: authTimestamp("expires_at"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: authTimestamp("created_at"),
    updatedAt: authTimestamp("updated_at"),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** One row per sign-in method (email/password, Google, GitHub…). */
export const accounts = sqliteTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp_ms" }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp_ms" }),
    scope: text("scope"),
    password: text("password"),
    createdAt: authTimestamp("created_at"),
    updatedAt: authTimestamp("updated_at"),
  },
  (t) => [index("accounts_user_idx").on(t.userId)],
);

/** Short-lived tokens: password resets, email verification, OAuth state. */
export const verifications = sqliteTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: authTimestamp("expires_at"),
    createdAt: authTimestamp("created_at"),
    updatedAt: authTimestamp("updated_at"),
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

/* Application tables. Timestamps are integer milliseconds since the epoch. */

export const teams = sqliteTable("teams", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  inviteCode: text("invite_code").notNull().unique(),
  createdAt: timestamp("created_at"),
});

export const teamMembers = sqliteTable(
  "team_members",
  {
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<TeamRole>().notNull(),
    joinedAt: timestamp("joined_at"),
  },
  (t) => [
    primaryKey({ columns: [t.teamId, t.userId] }),
    index("team_members_user_idx").on(t.userId),
    check("team_members_role_check", sql`${t.role} in ('admin', 'member')`),
  ],
);

export const sprints = sqliteTable(
  "sprints",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** ISO date of the first Monday. */
    startDate: text("start_date").notNull(),
    weeks: integer("weeks").notNull(),
    createdAt: timestamp("created_at"),
  },
  (t) => [
    index("sprints_team_start_idx").on(t.teamId, t.startDate),
    check("sprints_weeks_check", sql`${t.weeks} between 1 and 4`),
  ],
);

export const entries = sqliteTable(
  "entries",
  {
    id: text("id").primaryKey(),
    sprintId: text("sprint_id")
      .notNull()
      .references(() => sprints.id, { onDelete: "cascade" }),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
    text: text("text").notNull(),
    sentiment: text("sentiment").$type<Sentiment>().notNull(),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [
    index("entries_sprint_idx").on(t.sprintId),
    check("entries_sentiment_check", sql`${t.sentiment} in ('good', 'neutral', 'bad')`),
    check("entries_dates_check", sql`${t.startDate} <= ${t.endDate}`),
  ],
);

export const links = sqliteTable(
  "links",
  {
    id: text("id").primaryKey(),
    sprintId: text("sprint_id")
      .notNull()
      .references(() => sprints.id, { onDelete: "cascade" }),
    fromEntryId: text("from_entry_id")
      .notNull()
      .references(() => entries.id, { onDelete: "cascade" }),
    toEntryId: text("to_entry_id")
      .notNull()
      .references(() => entries.id, { onDelete: "cascade" }),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at"),
  },
  (t) => [
    index("links_sprint_idx").on(t.sprintId),
    index("links_to_idx").on(t.toEntryId),
    // Plus `links_pair_unique` on (min(from, to), max(from, to)), so there is
    // one arrow per pair whichever way it points. drizzle-kit can't emit
    // expression indexes, so it lives in migrations/0001_links_pair_unique.sql.
    uniqueIndex("links_from_to_unique").on(t.fromEntryId, t.toEntryId),
    check("links_no_self_check", sql`${t.fromEntryId} <> ${t.toEntryId}`),
  ],
);
