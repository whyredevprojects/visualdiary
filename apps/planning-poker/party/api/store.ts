/**
 * Planning Poker's own tables (migrations/), as plain D1 prepared statements.
 * Users belong to the central accounts service; these tables hold their ids only (names come
 * from `env.ACCOUNTS.getUsers`, see users.ts).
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
  /** NULL only for sessions the pre-rooms Worker wrote; queries leave those out. */
  room_id: string;
  name: string;
  created_by: string;
  created_at: number;
  closed_at: number | null;
  closed_by: string | null;
}

/*
 * Roles. `team_members.role` is 'owner', 'admin' or 'member', one owner per team (migration
 * 0004). Everything that isn't the owner can be removed, can leave and can be handed the team.
 */

/** The `team_members` row is the owner's or an admin's: a "manager" (`canManage`). */
export const IS_MANAGER = "role IN ('owner', 'admin')";

/**
 * The caller's row `c` may make, unmake and remove admins: the owner and admins (the owner's
 * decision on open question 1 of custom-kinds-ux.md). Nobody acts on the owner: every statement
 * that does this also requires the target's `role <> 'owner'`. The client says the same in
 * `canManageAdmins` (shared/team-api.ts).
 */
const CALLER_MANAGES_ADMINS = "c.role IN ('owner', 'admin')";

/**
 * After a handover the old owner stays in the team as an admin (open question 3 of
 * custom-kinds-ux.md). False would make them a plain member.
 */
const FORMER_OWNER_STAYS_ADMIN = true;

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
         (SELECT COUNT(*) FROM team_sessions s
          WHERE s.team_id = t.id AND s.closed_at IS NULL AND s.room_id IS NOT NULL)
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

/** The name of the room every team is created with. */
export const GENERAL_ROOM_NAME = "General";

/** Creates the team with its owner, its invite link and its first room, "General". */
export async function createTeam(
  db: D1Database,
  team: TeamRow,
  invite: { token: string; createdAt: number },
  generalRoomId: string,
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
        "INSERT INTO team_invites (team_id, token, created_by, created_at) VALUES (?, ?, ?, ?)",
      )
      .bind(team.id, invite.token, team.created_by, invite.createdAt),
    db
      .prepare(
        "INSERT INTO team_rooms (id, team_id, name, created_by, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .bind(generalRoomId, team.id, GENERAL_ROOM_NAME, team.created_by, team.created_at),
  ]);
}

export async function renameTeam(db: D1Database, teamId: string, name: string): Promise<void> {
  await db.prepare("UPDATE teams SET name = ? WHERE id = ?").bind(name, teamId).run();
}

/**
 * Deletes the team while `ownerId` is its owner (and, with `onlyIfSoleMember`, its only member),
 * in one statement, so a concurrent ownership transfer or invite accept can't slip in between a
 * check and the delete. Members, invite, rooms and sessions go with it (ON DELETE CASCADE).
 * `openSessionIds` are the sessions that were open when it went and `roomIds` its non-archived
 * rooms (the ones that can have lobby sockets), read in the same transaction.
 */
export async function deleteTeam(
  db: D1Database,
  teamId: string,
  ownerId: string,
  { onlyIfSoleMember = false }: { onlyIfSoleMember?: boolean } = {},
): Promise<{ deleted: boolean; openSessionIds: string[]; roomIds: string[] }> {
  const [open, rooms, del] = await db.batch([
    db.prepare("SELECT id FROM team_sessions WHERE team_id = ? AND closed_at IS NULL").bind(teamId),
    db.prepare("SELECT id FROM team_rooms WHERE team_id = ? AND archived_at IS NULL").bind(teamId),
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
  const idsOf = (res: D1Result | undefined) =>
    deleted ? ((res?.results ?? []) as { id: string }[]).map((r) => r.id) : [];
  return { deleted, openSessionIds: idsOf(open), roomIds: idsOf(rooms) };
}

export async function members(db: D1Database, teamId: string): Promise<MemberRow[]> {
  const { results } = await db
    .prepare(
      `SELECT m.team_id, m.user_id, m.role, m.joined_at FROM team_members m
       WHERE m.team_id = ? ORDER BY m.role = 'owner' DESC, m.role = 'admin' DESC, m.joined_at`,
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
    .prepare(`SELECT m.role FROM team_members m WHERE team_id = ? AND user_id = ?`)
    .bind(teamId, userId)
    .first<{ role: TeamRole }>();
  return row?.role ?? null;
}

/**
 * Adds `userId` to the team whose current invite has `token`, in one statement: if the invite
 * was regenerated or the team deleted meanwhile, nothing is added. True when a row was added
 * (false: already a member, or the invite no longer leads to `teamId`).
 */
export async function addMemberByInvite(
  db: D1Database,
  teamId: string,
  token: string,
  userId: string,
  now: number,
): Promise<boolean> {
  // The WHERE clause also keeps SQLite from reading ON CONFLICT as a join constraint.
  const res = await db
    .prepare(
      `INSERT INTO team_members (team_id, user_id, role, joined_at)
       SELECT team_id, ?3, 'member', ?4 FROM team_invites WHERE team_id = ?1 AND token = ?2
       ON CONFLICT (team_id, user_id) DO NOTHING`,
    )
    .bind(teamId, token, userId, now)
    .run();
  return res.meta.changes > 0;
}

/**
 * Removes `userId` while they aren't the owner (a concurrent ownership transfer can't make this
 * delete the new owner) and, with `callerId`, while the caller may remove them: the owner and
 * admins remove members, and admins too while they may manage admins (`CALLER_MANAGES_ADMINS`).
 * So a concurrent handover to the target or demotion of the caller makes it a no-op. False when nothing was removed.
 */
export async function removeMember(
  db: D1Database,
  teamId: string,
  userId: string,
  callerId: string | null = null,
): Promise<boolean> {
  const res = await db
    .prepare(
      `DELETE FROM team_members WHERE team_id = ?1 AND user_id = ?2 AND role <> 'owner'
         AND (?3 IS NULL OR EXISTS (
           SELECT 1 FROM team_members c WHERE c.team_id = ?1 AND c.user_id = ?3
             AND (${CALLER_MANAGES_ADMINS}
                  OR (c.role = 'admin' AND team_members.role = 'member'))))`,
    )
    .bind(teamId, userId, callerId)
    .run();
  return res.meta.changes > 0;
}

/**
 * Makes `userId` an admin (`admin` true) or a plain member, while they aren't the owner and the
 * caller may manage admins (`CALLER_MANAGES_ADMINS`). Idempotent: true also when nothing changed.
 * False when the target isn't a member or admin of the team, or the caller lacks the right.
 */
export async function setAdmin(
  db: D1Database,
  teamId: string,
  userId: string,
  callerId: string,
  admin: boolean,
): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE team_members SET role = ?4
       WHERE team_id = ?1 AND user_id = ?2 AND role <> 'owner'
         AND EXISTS (SELECT 1 FROM team_members c
                     WHERE c.team_id = ?1 AND c.user_id = ?3 AND ${CALLER_MANAGES_ADMINS})`,
    )
    .bind(teamId, userId, callerId, admin ? "admin" : "member")
    .run();
  return res.meta.changes > 0;
}

/**
 * Makes `newOwner` (a member or an admin) the owner and `oldOwner` an admin
 * (`FORMER_OWNER_STAYS_ADMIN`), atomically. Other admins stay admins. False (and nothing changed)
 * when `newOwner` isn't in the team or `oldOwner` isn't the owner any more.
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
         WHERE team_id = ?1 AND user_id = ?2 AND role <> 'owner'
           AND EXISTS (SELECT 1 FROM team_members
                       WHERE team_id = ?1 AND user_id = ?3 AND role = 'owner')`,
      )
      .bind(teamId, newOwner, oldOwner),
    db
      .prepare(
        `UPDATE team_members SET role = ?4
         WHERE team_id = ?1 AND user_id = ?2 AND role = 'owner'
           AND EXISTS (SELECT 1 FROM team_members
                       WHERE team_id = ?1 AND user_id = ?3 AND role = 'owner')`,
      )
      .bind(teamId, oldOwner, newOwner, FORMER_OWNER_STAYS_ADMIN ? "admin" : "member"),
  ]);
  return (promote?.meta.changes ?? 0) > 0;
}

export async function inviteOf(
  db: D1Database,
  teamId: string,
): Promise<{ token: string; created_at: number } | null> {
  return db
    .prepare("SELECT token, created_at FROM team_invites WHERE team_id = ?")
    .bind(teamId)
    .first<{ token: string; created_at: number }>();
}

/** Replaces the team's invite (the old token stops working). */
export async function setInvite(
  db: D1Database,
  teamId: string,
  token: string,
  userId: string,
  now: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO team_invites (team_id, token, created_by, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (team_id) DO UPDATE SET
         token = excluded.token, created_by = excluded.created_by,
         created_at = excluded.created_at`,
    )
    .bind(teamId, token, userId, now)
    .run();
}

export async function deleteInvite(db: D1Database, teamId: string): Promise<void> {
  await db.prepare("DELETE FROM team_invites WHERE team_id = ?").bind(teamId).run();
}

export async function teamByInvite(db: D1Database, token: string): Promise<TeamRow | null> {
  return db
    .prepare(
      `SELECT t.id, t.name, t.created_by, t.created_at
       FROM team_invites i JOIN teams t ON t.id = i.team_id WHERE i.token = ?`,
    )
    .bind(token)
    .first<TeamRow>();
}

// --- Sessions ---
//
// Sessions with room_id NULL (written by the old Worker during the 0002 deploy, until
// 0003_rooms_backfill.sql moves them) are left out of every query.

const SESSION_COLUMNS = "id, team_id, room_id, name, created_by, created_at, closed_at, closed_by";

/** The team's live sessions (at most one per room), newest first. */
export async function liveSessions(db: D1Database, teamId: string): Promise<SessionRow[]> {
  const { results } = await db
    .prepare(
      `SELECT ${SESSION_COLUMNS} FROM team_sessions
       WHERE team_id = ? AND closed_at IS NULL AND room_id IS NOT NULL
       ORDER BY created_at DESC, id`,
    )
    .bind(teamId)
    .all<SessionRow>();
  return results;
}

/** The team's most recently ended sessions, across its rooms. */
export async function closedSessions(
  db: D1Database,
  teamId: string,
  limit: number,
): Promise<SessionRow[]> {
  const { results } = await db
    .prepare(
      `SELECT ${SESSION_COLUMNS} FROM team_sessions
       WHERE team_id = ? AND closed_at IS NOT NULL AND room_id IS NOT NULL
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
    .prepare(
      `SELECT ${SESSION_COLUMNS} FROM team_sessions
       WHERE id = ? AND team_id = ? AND room_id IS NOT NULL`,
    )
    .bind(sessionId, teamId)
    .first<SessionRow>();
}

/**
 * One page of room `roomId`'s ended sessions, by `closed_at` descending (then id descending),
 * those that ended before `before` (all with null). `nextBefore` is the `before` of the next
 * page, or null on the last one.
 *
 * Sessions that ended in the same millisecond are never split across two pages: when the page
 * would end inside such a group, the group moves to the next page (`nextBefore` = its time + 1).
 * A page made of one group only is returned whole, however long.
 */
export async function roomHistory(
  db: D1Database,
  roomId: string,
  before: number | null,
  limit: number,
): Promise<{ sessions: SessionRow[]; nextBefore: number | null }> {
  const { results } = await db
    .prepare(
      `SELECT ${SESSION_COLUMNS} FROM team_sessions
       WHERE room_id = ?1 AND closed_at IS NOT NULL AND (?2 IS NULL OR closed_at < ?2)
       ORDER BY closed_at DESC, id DESC LIMIT ?3`,
    )
    .bind(roomId, before, limit + 1)
    .all<SessionRow & { closed_at: number }>();
  if (results.length <= limit) return { sessions: results, nextBefore: null };
  const page = results.slice(0, limit);
  const last = page[page.length - 1]?.closed_at ?? 0;
  if (results[limit]?.closed_at !== last) return { sessions: page, nextBefore: last };
  const whole = page.filter((s) => s.closed_at > last);
  if (whole.length > 0) return { sessions: whole, nextBefore: last + 1 };
  // Every row of the page ended at `last`: return that whole group.
  const { results: group } = await db
    .prepare(
      `SELECT ${SESSION_COLUMNS} FROM team_sessions
       WHERE room_id = ? AND closed_at = ? ORDER BY id DESC`,
    )
    .bind(roomId, last)
    .all<SessionRow>();
  return { sessions: group, nextBefore: last };
}

/**
 * Starts session `row` (its `room_id`, team, name, creator and time; it is inserted live) in
 * one conditional statement: only while the room exists in `row.team_id`, isn't archived, and
 * has no live session. Two concurrent starts therefore create one session.
 *
 * Returns `started` with `row`, or otherwise what stood in the way, read right after: the
 * session that is live now (`live`), `archived`, or `missing` (no such room in the team).
 */
export async function startSession(
  db: D1Database,
  row: SessionRow,
): Promise<
  | { result: "started"; session: SessionRow }
  | { result: "live"; session: SessionRow }
  | { result: "archived" }
  | { result: "missing" }
> {
  // A live session can end between the insert and the read; then try again.
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await db
      .prepare(
        `INSERT INTO team_sessions
           (id, team_id, room_id, name, created_by, created_at, closed_at, closed_by)
         SELECT ?1, r.team_id, r.id, ?4, ?5, ?6, NULL, NULL FROM team_rooms r
         WHERE r.id = ?3 AND r.team_id = ?2 AND r.archived_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM team_sessions s
                           WHERE s.room_id = ?3 AND s.closed_at IS NULL)`,
      )
      .bind(row.id, row.team_id, row.room_id, row.name, row.created_by, row.created_at)
      .run();
    if (res.meta.changes > 0) {
      return { result: "started", session: { ...row, closed_at: null, closed_by: null } };
    }
    const room = await roomOf(db, row.team_id, row.room_id);
    if (!room) return { result: "missing" };
    if (room.archived_at !== null) return { result: "archived" };
    const live = await liveSessionOf(db, row.room_id);
    if (live) return { result: "live", session: live };
  }
  throw new Error("Could not start a session");
}

/** Room `roomId`'s live session, or null. */
export async function liveSessionOf(db: D1Database, roomId: string): Promise<SessionRow | null> {
  return db
    .prepare(`SELECT ${SESSION_COLUMNS} FROM team_sessions WHERE room_id = ? AND closed_at IS NULL`)
    .bind(roomId)
    .first<SessionRow>();
}

/**
 * Makes ended session `sessionId` live again, in one conditional statement: only while its room
 * isn't archived and has no other live session. `resumed` also when it was live already.
 * Otherwise what stood in the way: `busy` (another session is live in the room), `archived`,
 * or `missing` (the session is gone).
 */
export async function resumeSession(
  db: D1Database,
  sessionId: string,
): Promise<"resumed" | "busy" | "archived" | "missing"> {
  const res = await db
    .prepare(
      `UPDATE team_sessions SET closed_at = NULL, closed_by = NULL
       WHERE id = ?1 AND closed_at IS NOT NULL AND room_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM team_rooms r
                     WHERE r.id = team_sessions.room_id AND r.archived_at IS NULL)
         AND NOT EXISTS (SELECT 1 FROM team_sessions o
                         WHERE o.room_id = team_sessions.room_id AND o.closed_at IS NULL)`,
    )
    .bind(sessionId)
    .run();
  if (res.meta.changes > 0) return "resumed";
  const row = await db
    .prepare(
      `SELECT s.closed_at IS NULL AS live, r.archived_at IS NOT NULL AS archived
       FROM team_sessions s JOIN team_rooms r ON r.id = s.room_id WHERE s.id = ?`,
    )
    .bind(sessionId)
    .first<{ live: number; archived: number }>();
  if (!row) return "missing";
  if (row.live === 1) return "resumed";
  return row.archived === 1 ? "archived" : "busy";
}

/**
 * What the WebSocket gate needs about a session channel: the session's team, whether it is
 * open, and whether `userId` is a member. Null when there is no such session.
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
       FROM team_sessions s WHERE s.id = ? AND s.room_id IS NOT NULL`,
    )
    .bind(userId, sessionId)
    .first<{ team_id: string; open: number; member: number }>();
  if (!row) return null;
  return { teamId: row.team_id, open: row.open === 1, member: row.member === 1 };
}

// --- Rooms ---

export interface RoomRow {
  id: string;
  team_id: string;
  name: string;
  created_by: string;
  created_at: number;
  archived_at: number | null;
  archived_by: string | null;
}

/** A room with its history counts (ended sessions only). */
export interface RoomListRow extends RoomRow {
  session_count: number;
  last_session_at: number | null;
}

const ROOM_LIST_COLUMNS = `r.id, r.team_id, r.name, r.created_by, r.created_at, r.archived_at,
  r.archived_by,
  (SELECT COUNT(*) FROM team_sessions s WHERE s.room_id = r.id AND s.closed_at IS NOT NULL)
    AS session_count,
  (SELECT MAX(s.closed_at) FROM team_sessions s WHERE s.room_id = r.id) AS last_session_at`;

/** The team's rooms (archived ones too), by name (case-insensitive), then age. */
export async function roomsOf(db: D1Database, teamId: string): Promise<RoomListRow[]> {
  const { results } = await db
    .prepare(
      `SELECT ${ROOM_LIST_COLUMNS} FROM team_rooms r WHERE r.team_id = ?
       ORDER BY r.name COLLATE NOCASE, r.created_at, r.id`,
    )
    .bind(teamId)
    .all<RoomListRow>();
  return results;
}

/** Room `roomId` of team `teamId`, or null. */
export async function roomOf(
  db: D1Database,
  teamId: string,
  roomId: string,
): Promise<RoomListRow | null> {
  return db
    .prepare(`SELECT ${ROOM_LIST_COLUMNS} FROM team_rooms r WHERE r.id = ? AND r.team_id = ?`)
    .bind(roomId, teamId)
    .first<RoomListRow>();
}

/** The ids of the team's non-archived rooms (the ones that can have lobby sockets). */
export async function activeRoomIds(db: D1Database, teamId: string): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT id FROM team_rooms WHERE team_id = ? AND archived_at IS NULL")
    .bind(teamId)
    .all<{ id: string }>();
  return results.map((r) => r.id);
}

/*
 * Name clashes: case-insensitive among the team's non-archived rooms. COLLATE NOCASE folds
 * ASCII letters only, so "Café" and "CAFÉ" can coexist.
 */
const NAME_CLASH = `EXISTS (SELECT 1 FROM team_rooms o
  WHERE o.team_id = ?2 AND o.archived_at IS NULL AND o.id != ?1 AND o.name = ?3 COLLATE NOCASE)`;
const AT_LIMIT = `(SELECT COUNT(*) FROM team_rooms o
  WHERE o.team_id = ?2 AND o.archived_at IS NULL AND o.id != ?1) >= ?4`;

/** Why a room couldn't take a name, or was created/unarchived: which rule it broke. */
export type RoomConflict = "name_taken" | "room_limit";

async function roomConflict(
  db: D1Database,
  roomId: string,
  teamId: string,
  name: string,
  limit: number,
): Promise<RoomConflict | null> {
  const row = await db
    .prepare(`SELECT ${NAME_CLASH} AS clash, ${AT_LIMIT} AS at_limit`)
    .bind(roomId, teamId, name, limit)
    .first<{ clash: number; at_limit: number }>();
  if (row?.clash === 1) return "name_taken";
  if (row?.at_limit === 1) return "room_limit";
  return null;
}

/**
 * Inserts room `row` (active), in one conditional statement: only while the team exists, has
 * fewer than `limit` active rooms, and none of them is called `row.name` (case-insensitive).
 * Returns null when created, else the rule it broke, or `missing` when the team is gone.
 */
export async function createRoom(
  db: D1Database,
  row: Omit<RoomRow, "archived_at" | "archived_by">,
  limit: number,
): Promise<RoomConflict | "missing" | null> {
  const res = await db
    .prepare(
      `INSERT INTO team_rooms (id, team_id, name, created_by, created_at)
       SELECT ?1, t.id, ?3, ?5, ?6 FROM teams t
       WHERE t.id = ?2 AND NOT ${NAME_CLASH} AND NOT ${AT_LIMIT}`,
    )
    .bind(row.id, row.team_id, row.name, limit, row.created_by, row.created_at)
    .run();
  if (res.meta.changes > 0) return null;
  const team = await db.prepare("SELECT 1 FROM teams WHERE id = ?").bind(row.team_id).first();
  if (!team) return "missing";
  return (await roomConflict(db, row.id, row.team_id, row.name, limit)) ?? "name_taken";
}

/**
 * Renames the room, in one conditional statement: an active room only while no other active
 * room of the team has that name (case-insensitive); an archived room always (the check comes
 * with unarchiving). Returns null when renamed, `name_taken`, or `missing`.
 */
export async function renameRoom(
  db: D1Database,
  teamId: string,
  roomId: string,
  name: string,
): Promise<"name_taken" | "missing" | null> {
  const res = await db
    .prepare(
      `UPDATE team_rooms SET name = ?3
       WHERE id = ?1 AND team_id = ?2 AND (archived_at IS NOT NULL OR NOT ${NAME_CLASH})`,
    )
    .bind(roomId, teamId, name)
    .run();
  if (res.meta.changes > 0) return null;
  return (await roomOf(db, teamId, roomId)) ? "name_taken" : "missing";
}

/**
 * Archives the room while `managerId` is the team's owner or an admin, and ends its live session
 * (closed_by NULL: ended automatically), in one transaction. `archived` is false when it was
 * archived already, is gone, or the caller is no longer a manager; `endedSessionIds` are the sessions this
 * call ended (their channels need disconnecting).
 */
export async function archiveRoom(
  db: D1Database,
  teamId: string,
  roomId: string,
  managerId: string,
  now: number,
): Promise<{ archived: boolean; endedSessionIds: string[] }> {
  const [archive, ended] = await db.batch([
    db
      .prepare(
        `UPDATE team_rooms SET archived_at = ?4, archived_by = ?3
         WHERE id = ?1 AND team_id = ?2 AND archived_at IS NULL
           AND EXISTS (SELECT 1 FROM team_members
                       WHERE team_id = ?2 AND user_id = ?3 AND ${IS_MANAGER})`,
      )
      .bind(roomId, teamId, managerId, now),
    // Only when the statement above archived it (archived_at is exactly this call's `now`).
    db
      .prepare(
        `UPDATE team_sessions SET closed_at = ?2, closed_by = NULL
         WHERE room_id = ?1 AND closed_at IS NULL
           AND EXISTS (SELECT 1 FROM team_rooms WHERE id = ?1 AND archived_at = ?2
                       AND archived_by = ?3)
         RETURNING id`,
      )
      .bind(roomId, now, managerId),
  ]);
  const archived = (archive?.meta.changes ?? 0) > 0;
  const ids = ((ended?.results ?? []) as { id: string }[]).map((r) => r.id);
  return { archived, endedSessionIds: archived ? ids : [] };
}

/**
 * Unarchives the room while `managerId` is the team's owner or an admin, in one conditional
 * statement: only
 * while the team has fewer than `limit` active rooms and none called like this one. Returns
 * null when it is active now (also when it was already), else the rule it broke or `missing`.
 */
export async function unarchiveRoom(
  db: D1Database,
  teamId: string,
  roomId: string,
  managerId: string,
  limit: number,
): Promise<RoomConflict | "missing" | null> {
  const res = await db
    .prepare(
      `UPDATE team_rooms SET archived_at = NULL, archived_by = NULL
       WHERE id = ?1 AND team_id = ?2 AND archived_at IS NOT NULL
         AND NOT ${NAME_CLASH.replace("?3", "team_rooms.name")} AND NOT ${AT_LIMIT}
         AND EXISTS (SELECT 1 FROM team_members
                     WHERE team_id = ?2 AND user_id = ?3 AND ${IS_MANAGER})`,
    )
    .bind(roomId, teamId, managerId, limit)
    .run();
  if (res.meta.changes > 0) return null;
  const room = await roomOf(db, teamId, roomId);
  if (!room) return "missing";
  if (room.archived_at === null) return null;
  return (await roomConflict(db, roomId, teamId, room.name, limit)) ?? "missing";
}

/**
 * Deletes the room and its sessions (ON DELETE CASCADE) while `managerId` is the team's owner or
 * an admin.
 * `liveSessionIds` are the sessions that were live when it went, read in the same transaction.
 */
export async function deleteRoom(
  db: D1Database,
  teamId: string,
  roomId: string,
  managerId: string,
): Promise<{ deleted: boolean; liveSessionIds: string[] }> {
  const [live, del] = await db.batch([
    db.prepare("SELECT id FROM team_sessions WHERE room_id = ? AND closed_at IS NULL").bind(roomId),
    db
      .prepare(
        `DELETE FROM team_rooms WHERE id = ?1 AND team_id = ?2
           AND EXISTS (SELECT 1 FROM team_members
                       WHERE team_id = ?2 AND user_id = ?3 AND ${IS_MANAGER})`,
      )
      .bind(roomId, teamId, managerId),
  ]);
  const deleted = (del?.meta.changes ?? 0) > 0;
  const ids = ((live?.results ?? []) as { id: string }[]).map((r) => r.id);
  return { deleted, liveSessionIds: deleted ? ids : [] };
}

// --- Lobbies ---

/** What a room's lobby (gate and `RoomLobby` Durable Object) needs to know, from `lobbyAccess`. */
export interface LobbyAccess {
  /** The room's team. */
  teamId: string;
  /** Whether the user passed to `lobbyAccess` is a member of that team right now. */
  member: boolean;
  /** Whether the room is archived (`archived_at IS NOT NULL`). The lobby refuses archived rooms. */
  archived: boolean;
  /** The room's current id and name. */
  room: { id: string; name: string };
  /**
   * The room's live session (`closed_at IS NULL`; at most one per room, by the unique index
   * `team_sessions_one_live`), or null. Always null for an archived room.
   */
  liveSession: SessionRow | null;
  /**
   * When no session is live: the room's most recently ended session (greatest `closed_at`, then
   * greatest id), or null when the room has none. Null whenever `liveSession` is set. The lobby
   * builds `LobbyState.lastEnded` from it (`closed_by` null = ended automatically).
   */
  lastEnded: SessionRow | null;
}

/**
 * Everything the lobby gate (`party/gate.ts`) and the `RoomLobby` Durable Object need about a
 * room, read in one round trip (a single statement or one `db.batch`, so the parts are
 * consistent with each other). Null when there is no room `roomId` (never created, or deleted;
 * also when its team was deleted). Never throws for a well-formed id; a D1 failure propagates.
 *
 * The caller decides: the gate refuses (404) when null, `!member` or `archived`; the lobby's
 * `onConnect` closes the socket with `CLOSE_CODES.removed` when `!member` and
 * `CLOSE_CODES.roomGone` when null or `archived`. `refresh()` calls it with the connection's
 * user id or any id and ignores `member`.
 *
 * Sessions with `room_id` NULL (deploy window, section 8) are never returned.
 *
 * @param db The app's D1 database (`env.DB`).
 * @param roomId A room id (lowercase UUID, `ID_PATTERN`); the caller has validated the format.
 * @param userId The account whose membership `member` reports.
 */
export async function lobbyAccess(
  db: D1Database,
  roomId: string,
  userId: string,
): Promise<LobbyAccess | null> {
  const [room, live, last] = await db.batch([
    db
      .prepare(
        `SELECT r.id, r.team_id, r.name, r.archived_at IS NOT NULL AS archived,
           EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = r.team_id AND m.user_id = ?2)
             AS member
         FROM team_rooms r WHERE r.id = ?1`,
      )
      .bind(roomId, userId),
    db
      .prepare(
        `SELECT ${SESSION_COLUMNS} FROM team_sessions WHERE room_id = ? AND closed_at IS NULL`,
      )
      .bind(roomId),
    db
      .prepare(
        `SELECT ${SESSION_COLUMNS} FROM team_sessions WHERE room_id = ? AND closed_at IS NOT NULL
         ORDER BY closed_at DESC, id DESC LIMIT 1`,
      )
      .bind(roomId),
  ]);
  const r = room?.results[0] as
    | { id: string; team_id: string; name: string; archived: number; member: number }
    | undefined;
  if (!r) return null;
  const archived = r.archived === 1;
  const liveSession = archived ? null : ((live?.results[0] as SessionRow | undefined) ?? null);
  return {
    teamId: r.team_id,
    member: r.member === 1,
    archived,
    room: { id: r.id, name: r.name },
    liveSession,
    lastEnded: liveSession ? null : ((last?.results[0] as SessionRow | undefined) ?? null),
  };
}

/**
 * Ends session `sessionId` if, and only if, it is still live, in one conditional statement
 * (`UPDATE team_sessions SET closed_at = ?now, closed_by = ?userId WHERE id = ? AND closed_at
 * IS NULL`), so a concurrent End, Resume or second alarm can't end a session twice or end a
 * session that was resumed meanwhile under a stale check.
 *
 * Used by the End route (`userId` = the caller) and by the lobby's 30-minute alarm and room
 * archive/delete (`userId` null: "ended automatically"). It only writes D1: the caller then
 * disconnects the session channel and refreshes the lobby (see `rooms.ts`).
 *
 * @param db The app's D1 database (`env.DB`).
 * @param sessionId The session to end. No team or room check: callers have done that.
 * @param userId Who ended it, or null when it ended by itself.
 * @param now The `closed_at` to write (epoch ms).
 * @returns True when this call ended it; false when it was already ended or doesn't exist.
 */
export async function endSessionIfLive(
  db: D1Database,
  sessionId: string,
  userId: string | null,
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
