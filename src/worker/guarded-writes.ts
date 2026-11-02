/**
 * Writes whose business rule is enforced *inside* the SQL statement.
 *
 * Route handlers validate first so they can return precise error messages,
 * but a check followed by a separate write can race with a concurrent
 * request. Each function here repeats the rule as a condition on the write
 * itself and reports whether a row changed, so the invariant holds even
 * when two requests interleave.
 */

import { sql } from "drizzle-orm";
import type { TeamRole } from "../shared/domain";
import type { Database } from "./db/client";

/** End date (last Friday) of a sprint row, in SQL. */
const sprintEnd = (startCol: string, weeksCol: string) =>
  sql.raw(`date(${startCol}, '+' || (${weeksCol} * 7 - 3) || ' days')`);

async function changes(result: Promise<D1Result>): Promise<number> {
  return (await result).meta.changes ?? 0;
}

const adminCountAbove = (teamId: string, n: number) =>
  sql`(select count(*) from team_members where team_id = ${teamId} and role = 'admin') > ${n}`;

/** Changes a member's role unless that would leave the team without admins. */
export async function setRoleKeepingAnAdmin(
  db: Database,
  teamId: string,
  userId: string,
  role: TeamRole,
) {
  return (
    (await changes(
      db.run(sql`
        update team_members set role = ${role}
        where team_id = ${teamId} and user_id = ${userId}
          and (role <> 'admin' or ${role} = 'admin' or ${adminCountAbove(teamId, 1)})`),
    )) > 0
  );
}

/** Removes a member unless they are the team's last admin. */
export async function removeMemberKeepingAnAdmin(db: Database, teamId: string, userId: string) {
  return (
    (await changes(
      db.run(sql`
        delete from team_members
        where team_id = ${teamId} and user_id = ${userId}
          and (role <> 'admin' or ${adminCountAbove(teamId, 1)})`),
    )) > 0
  );
}

const overlapsAnother = (teamId: string, selfId: string, startDate: string, endDate: string) => sql`
  exists (
    select 1 from sprints other
    where other.team_id = ${teamId} and other.id <> ${selfId}
      and other.start_date <= ${endDate}
      and ${startDate} <= ${sprintEnd("other.start_date", "other.weeks")}
  )`;

export interface SprintRow {
  id: string;
  teamId: string;
  name: string;
  startDate: string;
  weeks: number;
  createdAt: number;
}

/** Inserts a sprint unless it overlaps another sprint in the team. */
export async function insertSprintWithoutOverlap(db: Database, row: SprintRow, endDate: string) {
  return (
    (await changes(
      db.run(sql`
        insert into sprints (id, team_id, name, start_date, weeks, created_at)
        select ${row.id}, ${row.teamId}, ${row.name}, ${row.startDate}, ${row.weeks}, ${row.createdAt}
        where not ${overlapsAnother(row.teamId, row.id, row.startDate, endDate)}`),
    )) > 0
  );
}

/**
 * Updates a sprint unless the new dates overlap another sprint or would
 * leave any of its entries outside the sprint. Entries only ever sit on
 * weekdays, so "inside" is simply start ≥ new start and end ≤ new end.
 */
export async function updateSprintSafely(
  db: Database,
  row: Omit<SprintRow, "createdAt">,
  endDate: string,
) {
  return (
    (await changes(
      db.run(sql`
        update sprints set name = ${row.name}, start_date = ${row.startDate}, weeks = ${row.weeks}
        where id = ${row.id}
          and not ${overlapsAnother(row.teamId, row.id, row.startDate, endDate)}
          and not exists (
            select 1 from entries
            where sprint_id = ${row.id} and (start_date < ${row.startDate} or end_date > ${endDate})
          )`),
    )) > 0
  );
}

/**
 * The sprint's dates as validated by the caller. Entry writes only apply
 * while the sprint still has exactly these dates, so a concurrent sprint
 * edit can't strand the entry outside it.
 */
export interface ValidatedSprint {
  id: string;
  startDate: string;
  weeks: number;
}

const sprintUnchanged = (s: ValidatedSprint) => sql`
  exists (select 1 from sprints where id = ${s.id} and start_date = ${s.startDate} and weeks = ${s.weeks})`;

export interface EntryRow {
  id: string;
  sprintId: string;
  authorId: string;
  startDate: string;
  endDate: string;
  text: string;
  sentiment: string;
  createdAt: number;
  updatedAt: number;
}

export async function insertEntryInSprint(db: Database, row: EntryRow, sprint: ValidatedSprint) {
  return (
    (await changes(
      db.run(sql`
        insert into entries (id, sprint_id, author_id, start_date, end_date, text, sentiment, created_at, updated_at)
        select ${row.id}, ${row.sprintId}, ${row.authorId}, ${row.startDate}, ${row.endDate},
               ${row.text}, ${row.sentiment}, ${row.createdAt}, ${row.updatedAt}
        where ${sprintUnchanged(sprint)}`),
    )) > 0
  );
}

export async function updateEntryInSprint(
  db: Database,
  row: Pick<EntryRow, "id" | "startDate" | "endDate" | "text" | "sentiment" | "updatedAt">,
  sprint: ValidatedSprint,
) {
  return (
    (await changes(
      db.run(sql`
        update entries
        set start_date = ${row.startDate}, end_date = ${row.endDate}, text = ${row.text},
            sentiment = ${row.sentiment}, updated_at = ${row.updatedAt}
        where id = ${row.id} and ${sprintUnchanged(sprint)}`),
    )) > 0
  );
}
