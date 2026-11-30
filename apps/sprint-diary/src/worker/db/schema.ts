import { users } from "@workspace/accounts/schema";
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

// The identity tables are shared by every product; re-exported so the
// Drizzle client (and drizzle-kit) see one schema for this database.
export * from "@workspace/accounts/schema";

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
