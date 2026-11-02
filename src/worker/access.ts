/**
 * Authorization lookups. Each helper loads a resource *through* the caller's
 * team membership, so "doesn't exist" and "not yours" are indistinguishable
 * (both 404) and no route can forget the membership check.
 */

import { and, eq } from "drizzle-orm";
import type { TeamRole } from "../shared/domain";
import type { Database } from "./db/client";
import { entries, sprints, teamMembers, teams } from "./db/schema";
import { forbidden, notFound } from "./lib/errors";

export async function requireMembership(db: Database, teamId: string, userId: string) {
  const row = await db
    .select({
      id: teams.id,
      name: teams.name,
      inviteCode: teams.inviteCode,
      role: teamMembers.role,
    })
    .from(teams)
    .innerJoin(teamMembers, eq(teamMembers.teamId, teams.id))
    .where(and(eq(teams.id, teamId), eq(teamMembers.userId, userId)))
    .get();
  if (!row) throw notFound("Team");
  return row;
}

export function assertAdmin(role: TeamRole): void {
  if (role !== "admin") throw forbidden("Only team admins can do that");
}

export async function requireSprint(db: Database, sprintId: string, userId: string) {
  const row = await db
    .select({ sprint: sprints, role: teamMembers.role, teamName: teams.name })
    .from(sprints)
    .innerJoin(teams, eq(teams.id, sprints.teamId))
    .innerJoin(
      teamMembers,
      and(eq(teamMembers.teamId, sprints.teamId), eq(teamMembers.userId, userId)),
    )
    .where(eq(sprints.id, sprintId))
    .get();
  if (!row) throw notFound("Sprint");
  return row;
}

/** Loads an entry the caller can see (any entry in one of their teams). */
export async function requireVisibleEntry(db: Database, entryId: string, userId: string) {
  const row = await db
    .select({ entry: entries, sprint: sprints })
    .from(entries)
    .innerJoin(sprints, eq(sprints.id, entries.sprintId))
    .innerJoin(
      teamMembers,
      and(eq(teamMembers.teamId, sprints.teamId), eq(teamMembers.userId, userId)),
    )
    .where(eq(entries.id, entryId))
    .get();
  if (!row) throw notFound("Entry");
  return row;
}

/** Loads an entry the caller may modify (their own). */
export async function requireOwnEntry(db: Database, entryId: string, userId: string) {
  const row = await requireVisibleEntry(db, entryId, userId);
  if (row.entry.authorId !== userId) throw forbidden("You can only change your own entries");
  return row;
}
