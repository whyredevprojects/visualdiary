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

/**
 * Removes a member unless they are the team's last admin. With
 * `newInviteCode`, the team's invite code is replaced in the same
 * transaction (only if the removal happened), so there is no moment when
 * the member is gone but their old link still works.
 */
export async function removeMemberKeepingAnAdmin(
  db: Database,
  teamId: string,
  userId: string,
  newInviteCode?: string,
) {
  const d1 = db.$client;
  const remove = d1
    .prepare(
      `delete from team_members
       where team_id = ?1 and user_id = ?2
         and (role <> 'admin' or (select count(*) from team_members where team_id = ?1 and role = 'admin') > 1)`,
    )
    .bind(teamId, userId);
  if (!newInviteCode) return ((await remove.run()).meta.changes ?? 0) > 0;
  // D1 runs a batch as one transaction, so nobody can observe the member
  // removed while the old code still works.
  const [removed] = await d1.batch([
    remove,
    // changes() reports the previous statement in this same transaction.
    d1
      .prepare("update teams set invite_code = ?2 where id = ?1 and changes() > 0")
      .bind(teamId, newInviteCode),
  ]);
  return (removed?.meta.changes ?? 0) > 0;
}

/**
 * Joins a team by invite code. The insert only happens while the code is
 * still current, so a link rotated a moment ago can't be used.
 * Returns the team id, or null when the code is unknown.
 */
export async function acceptInvite(db: Database, code: string, userId: string, now: number) {
  await db.run(sql`
    insert into team_members (team_id, user_id, role, joined_at)
    select id, ${userId}, 'member', ${now} from teams where invite_code = ${code}
    on conflict do nothing`);
  const row = await db.get<{ id: string }>(sql`select id from teams where invite_code = ${code}`);
  return row?.id ?? null;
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
 * `expected` is the row as the caller read it: if someone else changed it
 * meanwhile, nothing is written (no silent lost update).
 */
export async function updateSprintSafely(
  db: Database,
  row: Omit<SprintRow, "createdAt">,
  endDate: string,
  expected: Pick<SprintRow, "name" | "startDate" | "weeks">,
) {
  return (
    (await changes(
      db.run(sql`
        update sprints set name = ${row.name}, start_date = ${row.startDate}, weeks = ${row.weeks}
        where id = ${row.id}
          and name = ${expected.name} and start_date = ${expected.startDate} and weeks = ${expected.weeks}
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
