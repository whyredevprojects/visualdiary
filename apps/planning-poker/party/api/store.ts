/**
 * Planning Poker's own tables (migrations/0001_teams.sql), as plain D1 prepared statements.
 * Users live in ACCOUNTS_DB; their names are read from there by id (`userNames`).
 */

import type { TeamRole } from "../../src/app/shared/team-api";

export interface TeamRow {
  id: string;
  name: string;
  created_by: string;
  created_at: number;
}

export interface MemberRow {
  team_id: string;
  user_id: string;
  role: TeamRole;
  joined_at: number;
}

export interface SessionRow {
  id: string;
  team_id: string;
  name: string;
  created_by: string;
  created_at: number;
  closed_at: number | null;
  closed_by: string | null;
}

export interface TeamListRow extends TeamRow {
  role: TeamRole;
  member_count: number;
  open_session_count: number;
}

/** Teams `userId` belongs to, by name. */
export async function teamsOf(db: D1Database, userId: string): Promise<TeamListRow[]> {
  const { results } = await db
    .prepare(
      `SELECT t.id, t.name, t.created_by, t.created_at, m.role,
         (SELECT COUNT(*) FROM team_members mm WHERE mm.team_id = t.id) AS member_count,
         (SELECT COUNT(*) FROM team_sessions s WHERE s.team_id = t.id AND s.closed_at IS NULL)
           AS open_session_count
       FROM team_members m JOIN teams t ON t.id = m.team_id
       WHERE m.user_id = ?
       ORDER BY t.name COLLATE NOCASE, t.created_at`,
    )
    .bind(userId)
    .all<TeamListRow>();
  return results;
}

/** The team and the caller's role in it, or null when it doesn't exist or they aren't in it. */
export async function membership(
  db: D1Database,
  teamId: string,
  userId: string,
): Promise<{ team: TeamRow; role: TeamRole } | null> {
  const row = await db
    .prepare(
      `SELECT t.id, t.name, t.created_by, t.created_at, m.role
       FROM teams t JOIN team_members m ON m.team_id = t.id AND m.user_id = ?
       WHERE t.id = ?`,
    )
    .bind(userId, teamId)
    .first<TeamRow & { role: TeamRole }>();
  if (!row) return null;
  const { role, ...team } = row;
  return { team, role };
}

export async function createTeam(
  db: D1Database,
  team: TeamRow,
  invite: { tokenHash: string; createdAt: number },
): Promise<void> {
  await db.batch([
    db
      .prepare("INSERT INTO teams (id, name, created_by, created_at) VALUES (?, ?, ?, ?)")
      .bind(team.id, team.name, team.created_by, team.created_at),
    db
      .prepare(
        "INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)",
      )
      .bind(team.id, team.created_by, team.created_at),
    db
      .prepare(
        "INSERT INTO team_invites (team_id, token_hash, created_by, created_at) VALUES (?, ?, ?, ?)",
      )
      .bind(team.id, invite.tokenHash, team.created_by, invite.createdAt),
  ]);
}

export async function renameTeam(db: D1Database, teamId: string, name: string): Promise<void> {
  await db.prepare("UPDATE teams SET name = ? WHERE id = ?").bind(name, teamId).run();
}

/**
 * Deletes the team while `ownerId` is its owner (and, with `onlyIfSoleMember`, its only member),
 * in one statement, so a concurrent ownership transfer or invite accept can't slip in between a
 * check and the delete. Members, invite and sessions go with it (ON DELETE CASCADE).
 * `openSessionIds` are the sessions that were open when it went, read in the same transaction.
 */
export async function deleteTeam(
  db: D1Database,
  teamId: string,
  ownerId: string,
  { onlyIfSoleMember = false }: { onlyIfSoleMember?: boolean } = {},
): Promise<{ deleted: boolean; openSessionIds: string[] }> {
  const [open, del] = await db.batch([
    db.prepare("SELECT id FROM team_sessions WHERE team_id = ? AND closed_at IS NULL").bind(teamId),
    db
      .prepare(
        `DELETE FROM teams WHERE id = ?1
           AND EXISTS (SELECT 1 FROM team_members
                       WHERE team_id = ?1 AND user_id = ?2 AND role = 'owner')
           AND (?3 = 0 OR (SELECT COUNT(*) FROM team_members WHERE team_id = ?1) = 1)`,
      )
      .bind(teamId, ownerId, onlyIfSoleMember ? 1 : 0),
  ]);
  const deleted = (del?.meta.changes ?? 0) > 0;
  const ids = ((open?.results ?? []) as { id: string }[]).map((r) => r.id);
  return { deleted, openSessionIds: deleted ? ids : [] };
}

export async function members(db: D1Database, teamId: string): Promise<MemberRow[]> {
  const { results } = await db
    .prepare(
      `SELECT team_id, user_id, role, joined_at FROM team_members WHERE team_id = ?
       ORDER BY role = 'owner' DESC, joined_at`,
    )
    .bind(teamId)
    .all<MemberRow>();
  return results;
}

export async function memberCount(db: D1Database, teamId: string): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM team_members WHERE team_id = ?")
    .bind(teamId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export async function memberRole(
  db: D1Database,
  teamId: string,
  userId: string,
): Promise<TeamRole | null> {
  const row = await db
    .prepare("SELECT role FROM team_members WHERE team_id = ? AND user_id = ?")
    .bind(teamId, userId)
    .first<{ role: TeamRole }>();
  return row?.role ?? null;
}

/**
 * Adds `userId` to the team whose current invite has `tokenHash`, in one statement: if the invite
 * was regenerated or the team deleted meanwhile, nothing is added. True when a row was added
 * (false: already a member, or the invite no longer leads to `teamId`).
 */
export async function addMemberByInvite(
  db: D1Database,
  teamId: string,
  tokenHash: string,
  userId: string,
  now: number,
): Promise<boolean> {
  // The WHERE clause also keeps SQLite from reading ON CONFLICT as a join constraint.
  const res = await db
    .prepare(
      `INSERT INTO team_members (team_id, user_id, role, joined_at)
       SELECT team_id, ?3, 'member', ?4 FROM team_invites WHERE team_id = ?1 AND token_hash = ?2
       ON CONFLICT (team_id, user_id) DO NOTHING`,
    )
    .bind(teamId, tokenHash, userId, now)
    .run();
  return res.meta.changes > 0;
}

/**
 * Removes `userId` while they are a plain member (never the owner: a concurrent ownership
 * transfer can't make this delete the new owner) and, with `ownerId`, while that user is still
 * the owner. False when nothing was removed.
 */
export async function removeMember(
  db: D1Database,
  teamId: string,
  userId: string,
  ownerId: string | null = null,
): Promise<boolean> {
  const res = await db
    .prepare(
      `DELETE FROM team_members WHERE team_id = ?1 AND user_id = ?2 AND role = 'member'
         AND (?3 IS NULL OR EXISTS (SELECT 1 FROM team_members
                                    WHERE team_id = ?1 AND user_id = ?3 AND role = 'owner'))`,
    )
    .bind(teamId, userId, ownerId)
    .run();
  return res.meta.changes > 0;
}

/**
 * Makes `newOwner` (a member) the owner and `oldOwner` a member, atomically. False (and nothing
 * changed) when `newOwner` isn't a member or `oldOwner` isn't the owner any more.
 */
export async function transferOwnership(
  db: D1Database,
  teamId: string,
  oldOwner: string,
  newOwner: string,
): Promise<boolean> {
  // Both updates only apply while the roles are still as checked, so a race can't leave the
  // team with two owners or none.
  const [promote] = await db.batch([
    db
      .prepare(
        `UPDATE team_members SET role = 'owner'
         WHERE team_id = ?1 AND user_id = ?2 AND role = 'member'
           AND EXISTS (SELECT 1 FROM team_members
                       WHERE team_id = ?1 AND user_id = ?3 AND role = 'owner')`,
      )
      .bind(teamId, newOwner, oldOwner),
    db
      .prepare(
        `UPDATE team_members SET role = 'member'
         WHERE team_id = ?1 AND user_id = ?2 AND role = 'owner'
           AND EXISTS (SELECT 1 FROM team_members
                       WHERE team_id = ?1 AND user_id = ?3 AND role = 'owner')`,
      )
      .bind(teamId, oldOwner, newOwner),
  ]);
  return (promote?.meta.changes ?? 0) > 0;
}

export async function inviteOf(
  db: D1Database,
  teamId: string,
): Promise<{ created_at: number } | null> {
  return db
    .prepare("SELECT created_at FROM team_invites WHERE team_id = ?")
    .bind(teamId)
    .first<{ created_at: number }>();
}

/** Replaces the team's invite (the old token stops working). */
export async function setInvite(
  db: D1Database,
  teamId: string,
  tokenHash: string,
  userId: string,
  now: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO team_invites (team_id, token_hash, created_by, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (team_id) DO UPDATE SET
         token_hash = excluded.token_hash, created_by = excluded.created_by,
         created_at = excluded.created_at`,
    )
    .bind(teamId, tokenHash, userId, now)
    .run();
}

export async function deleteInvite(db: D1Database, teamId: string): Promise<void> {
  await db.prepare("DELETE FROM team_invites WHERE team_id = ?").bind(teamId).run();
}

export async function teamByInviteHash(db: D1Database, tokenHash: string): Promise<TeamRow | null> {
  return db
    .prepare(
      `SELECT t.id, t.name, t.created_by, t.created_at
       FROM team_invites i JOIN teams t ON t.id = i.team_id WHERE i.token_hash = ?`,
    )
    .bind(tokenHash)
    .first<TeamRow>();
}

const SESSION_COLUMNS = "id, team_id, name, created_by, created_at, closed_at, closed_by";

export async function openSessions(db: D1Database, teamId: string): Promise<SessionRow[]> {
  const { results } = await db
    .prepare(
      `SELECT ${SESSION_COLUMNS} FROM team_sessions WHERE team_id = ? AND closed_at IS NULL
       ORDER BY created_at DESC, id`,
    )
    .bind(teamId)
    .all<SessionRow>();
  return results;
}

export async function closedSessions(
  db: D1Database,
  teamId: string,
  limit: number,
): Promise<SessionRow[]> {
  const { results } = await db
    .prepare(
      `SELECT ${SESSION_COLUMNS} FROM team_sessions WHERE team_id = ? AND closed_at IS NOT NULL
       ORDER BY closed_at DESC, id LIMIT ?`,
    )
    .bind(teamId, limit)
    .all<SessionRow>();
  return results;
}

export async function sessionOf(
  db: D1Database,
  teamId: string,
  sessionId: string,
): Promise<SessionRow | null> {
  return db
    .prepare(`SELECT ${SESSION_COLUMNS} FROM team_sessions WHERE id = ? AND team_id = ?`)
    .bind(sessionId, teamId)
    .first<SessionRow>();
}

export async function createSession(db: D1Database, row: SessionRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO team_sessions (id, team_id, name, created_by, created_at, closed_at, closed_by)
       VALUES (?, ?, ?, ?, ?, NULL, NULL)`,
    )
    .bind(row.id, row.team_id, row.name, row.created_by, row.created_at)
    .run();
}

/** Closes an open session; false when it was already closed. */
export async function closeSession(
  db: D1Database,
  sessionId: string,
  userId: string,
  now: number,
): Promise<boolean> {
  const res = await db
    .prepare(
      "UPDATE team_sessions SET closed_at = ?, closed_by = ? WHERE id = ? AND closed_at IS NULL",
    )
    .bind(now, userId, sessionId)
    .run();
  return res.meta.changes > 0;
}

export async function reopenSession(db: D1Database, sessionId: string): Promise<void> {
  await db
    .prepare("UPDATE team_sessions SET closed_at = NULL, closed_by = NULL WHERE id = ?")
    .bind(sessionId)
    .run();
}

/**
 * What the WebSocket gate needs about a team room: the session's team, whether it is open, and
 * whether `userId` is a member. Null when there is no such session.
 */
export async function roomAccess(
  db: D1Database,
  sessionId: string,
  userId: string,
): Promise<{ teamId: string; open: boolean; member: boolean } | null> {
  const row = await db
    .prepare(
      `SELECT s.team_id, s.closed_at IS NULL AS open,
         EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = s.team_id AND m.user_id = ?)
           AS member
       FROM team_sessions s WHERE s.id = ?`,
    )
    .bind(userId, sessionId)
    .first<{ team_id: string; open: number; member: number }>();
  if (!row) return null;
  return { teamId: row.team_id, open: row.open === 1, member: row.member === 1 };
}

/** D1 allows at most 100 bound parameters per statement. */
const ID_CHUNK = 90;

/** Display names and emails from the shared identity database, by user id. */
export async function userNames(
  accountsDb: D1Database,
  ids: Iterable<string>,
): Promise<Map<string, { name: string; email: string }>> {
  const unique = [...new Set(ids)];
  const out = new Map<string, { name: string; email: string }>();
  for (let i = 0; i < unique.length; i += ID_CHUNK) {
    const chunk = unique.slice(i, i + ID_CHUNK);
    const { results } = await accountsDb
      .prepare(`SELECT id, name, email FROM users WHERE id IN (${chunk.map(() => "?").join(",")})`)
      .bind(...chunk)
      .all<{ id: string; name: string; email: string }>();
    for (const r of results) out.set(r.id, { name: r.name, email: r.email });
  }
  return out;
}
