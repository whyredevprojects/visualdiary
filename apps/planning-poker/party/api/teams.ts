/**
 * Teams, members, invite links, rooms and their sessions. Every route needs a signed-in user
 * (`requireUser`); a team the caller isn't in answers 404 (as if it didn't exist), and actions
 * that need the owner or an admin answer 403 to those without the role. After a D1 write that people in a room must see,
 * the route tells the room's lobby and the session channels (rooms.ts; section 9 of
 * docs/planning-poker/rooms-ux.md).
 */

import {
  badRequest,
  conflict,
  forbidden,
  HttpError,
  notFound,
  randomToken,
  requireUser,
} from "@workspace/accounts/app";
import { type Context, Hono } from "hono";
import {
  CLOSE_CODES,
  type CreateTeamResponse,
  canManage,
  canManageAdmins,
  ID_PATTERN,
  type InviteDto,
  type InvitePreviewDto,
  type JoinTeamResponse,
  LIMITS,
  type MemberDto,
  ROOM_ERROR_CODES,
  type SessionPageDto,
  type StartSessionResponse,
  sessionChannelName,
  type TeamDetailDto,
  type TeamKindsDto,
  type TeamKindViewDto,
  type TeamRole,
  type TeamRoomDetailDto,
  type TeamRoomDto,
  type TeamSessionDetailDto,
  type TeamSessionDto,
  type TeamSummaryDto,
} from "../../src/app/shared/team-api";
import type { AppEnv } from "./env";
import { listTeamKinds, setTeamKind, teamKindSummaries, viewTeamKind } from "./kinds";
import { disconnectLobbies, disconnectRooms, lobbyPresentCounts, refreshLobby } from "./rooms";
import * as store from "./store";
import { userNames } from "./users";

type Ctx = Context<AppEnv>;

// --- Input ---

async function jsonBody(c: Ctx, { optional = false } = {}): Promise<Record<string, unknown>> {
  const text = await c.req.text().catch(() => "");
  if (optional && text.trim() === "") return {};
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Refused below
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw badRequest("Expected a JSON object");
  }
  return body as Record<string, unknown>;
}

/** Trims and collapses inner whitespace; "" when not a string. */
const cleanName = (value: unknown): string =>
  typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";

function nameField(body: Record<string, unknown>, max: number): string {
  const name = cleanName(body["name"]);
  if (name.length === 0 || name.length > max) {
    const message = `Name must be 1–${max} characters`;
    throw badRequest(message, { name: message });
  }
  return name;
}

function tokenField(body: Record<string, unknown>): string {
  const token = body["token"];
  // 32 random bytes in base64url are 43 characters; allow some slack, refuse junk.
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,128}$/.test(token)) {
    throw notFound("Invite");
  }
  return token;
}

/** A path id in the Worker's format, or 404 (no query for junk). */
function idParam(c: Ctx, name: "teamId" | "sessionId" | "roomId" | "userId", what: string): string {
  const id = c.req.param(name) ?? "";
  if (name !== "userId" && !ID_PATTERN.test(id)) throw notFound(what);
  if (id.length === 0 || id.length > 128) throw notFound(what);
  return id;
}

// --- Errors of the room endpoints ---

const nameTaken = (name: string, message = `There's already a room called ${name}`) =>
  new HttpError(409, ROOM_ERROR_CODES.nameTaken, message, { name: message });
const roomLimit = () =>
  new HttpError(409, ROOM_ERROR_CODES.roomLimit, "Archive a room to add another");
const roomArchived = () =>
  new HttpError(409, ROOM_ERROR_CODES.roomArchived, "This room is archived");
const roomBusy = () =>
  new HttpError(409, ROOM_ERROR_CODES.roomBusy, "A session is already running in this room.");

// --- Access ---

/** The team and the caller's role, or 404 when it doesn't exist or they aren't in it. */
async function teamAccess(c: Ctx): Promise<{ team: store.TeamRow; role: TeamRole }> {
  const teamId = idParam(c, "teamId", "Team");
  const access = await store.membership(c.env.DB, teamId, c.var.user.id);
  if (!access) throw notFound("Team");
  return access;
}

const OWNER_ONLY = "Only the team owner can do that";
const MANAGERS_ONLY = "Only the team's owner or an admin can do that";

async function ownerAccess(c: Ctx): Promise<store.TeamRow> {
  const { team, role } = await teamAccess(c);
  if (role !== "owner") throw forbidden(OWNER_ONLY);
  return team;
}

/** The team and the caller's role, or 403 unless they are its owner or an admin. */
async function managerAccess(c: Ctx): Promise<{ team: store.TeamRow; role: TeamRole }> {
  const access = await teamAccess(c);
  if (!canManage(access.role)) throw forbidden(MANAGERS_ONLY);
  return access;
}

/** The team, or 403 unless the caller may make, unmake and remove admins (`canManageAdmins`). */
async function adminsAccess(c: Ctx): Promise<store.TeamRow> {
  const { team, role } = await teamAccess(c);
  if (!canManageAdmins(role)) throw forbidden(MANAGERS_ONLY);
  return team;
}

/** The team, the caller's role and the room, or 404. */
async function roomAccess(c: Ctx) {
  const { team, role } = await teamAccess(c);
  const roomId = idParam(c, "roomId", "Room");
  const room = await store.roomOf(c.env.DB, team.id, roomId);
  if (!room) throw notFound("Room");
  return { team, role, room };
}

// --- Invites ---

function inviteDto(token: string, createdAt: number): InviteDto {
  return { token, path: `/join/${token}`, createdAt };
}

function newInvite(): InviteDto {
  return inviteDto(randomToken(32), Date.now());
}

// --- Output ---

/** The account ids a session's DTO names. */
const sessionPeople = (s: store.SessionRow): string[] =>
  s.closed_by ? [s.created_by, s.closed_by] : [s.created_by];

function sessionDto(
  row: store.SessionRow,
  names: Map<string, string>,
  participants: number | null = null,
): TeamSessionDto {
  return {
    id: row.id,
    teamId: row.team_id,
    roomId: row.room_id,
    name: row.name,
    channel: sessionChannelName(row.id),
    createdBy: row.created_by,
    createdByName: names.get(row.created_by) ?? null,
    createdAt: row.created_at,
    closedAt: row.closed_at,
    closedBy: row.closed_by,
    closedByName: row.closed_by ? (names.get(row.closed_by) ?? null) : null,
    participants,
  };
}

function roomDto(
  row: store.RoomListRow,
  live: store.SessionRow | null,
  names: Map<string, string>,
  present: number | null,
): TeamRoomDto {
  const archived = row.archived_at !== null;
  return {
    id: row.id,
    teamId: row.team_id,
    name: row.name,
    createdAt: row.created_at,
    archivedAt: row.archived_at,
    liveSession: live && !archived ? sessionDto(live, names, present) : null,
    present: archived ? null : present,
    sessionCount: row.session_count,
    lastSessionAt: row.last_session_at,
  };
}

async function teamDetail(c: Ctx, team: store.TeamRow, role: TeamRole): Promise<TeamDetailDto> {
  const { DB, ACCOUNTS } = c.env;
  const [memberRows, roomRows, live, closed, invite, kinds] = await Promise.all([
    store.members(DB, team.id),
    store.roomsOf(DB, team.id),
    store.liveSessions(DB, team.id),
    store.closedSessions(DB, team.id, LIMITS.closedSessionsListed),
    store.inviteOf(DB, team.id),
    teamKindSummaries(c, team.id, canManage(role)),
  ]);
  const active = roomRows.filter((r) => r.archived_at === null);
  const ids = [...memberRows.map((m) => m.user_id), ...[...live, ...closed].flatMap(sessionPeople)];
  const [names, present] = await Promise.all([
    userNames(ACCOUNTS, ids),
    lobbyPresentCounts(
      c.env,
      active.map((r) => r.id),
    ),
  ]);
  const liveByRoom = new Map(live.map((s) => [s.room_id, s]));
  const members: MemberDto[] = memberRows.map((m) => ({
    userId: m.user_id,
    name: names.get(m.user_id) ?? "Former account",
    role: m.role,
    joinedAt: m.joined_at,
  }));
  const rooms = active.map((r) =>
    roomDto(r, liveByRoom.get(r.id) ?? null, names, present.get(r.id) ?? null),
  );
  return {
    id: team.id,
    name: team.name,
    createdAt: team.created_at,
    role,
    members,
    rooms,
    archivedRooms: roomRows
      .filter((r) => r.archived_at !== null)
      .map((r) => roomDto(r, null, names, null)),
    // Deprecated, kept filled until the team page moves to rooms.
    openSessions: rooms.flatMap((r) => (r.liveSession ? [r.liveSession] : [])),
    closedSessions: closed.map((s) => sessionDto(s, names)),
    invite: invite ? inviteDto(invite.token, invite.created_at) : null,
    kinds,
  };
}

/** A room as a `TeamRoomDto`, with its live session and (active rooms) its lobby's count. */
async function roomDetailDto(c: Ctx, room: store.RoomListRow): Promise<TeamRoomDto> {
  const active = room.archived_at === null;
  const live = active ? await store.liveSessionOf(c.env.DB, room.id) : null;
  const [names, present] = await Promise.all([
    userNames(c.env.ACCOUNTS, live ? sessionPeople(live) : []),
    active ? lobbyPresentCounts(c.env, [room.id]) : new Map<string, number | null>(),
  ]);
  return roomDto(room, live, names, present.get(room.id) ?? null);
}

/** A page of the room's history. */
async function historyPage(c: Ctx, roomId: string, before: number | null): Promise<SessionPageDto> {
  const page = await store.roomHistory(c.env.DB, roomId, before, LIMITS.sessionsPerPage);
  const names = await userNames(c.env.ACCOUNTS, page.sessions.flatMap(sessionPeople));
  return { sessions: page.sessions.map((s) => sessionDto(s, names)), nextBefore: page.nextBefore };
}

/** The `?before=` of a history request: a non-negative integer, or null when absent. */
function beforeQuery(c: Ctx): number | null {
  const raw = c.req.query("before");
  if (raw === undefined || raw === "") return null;
  if (!/^\d{1,16}$/.test(raw)) throw badRequest("before must be a time in milliseconds");
  return Number(raw);
}

async function sessionDetail(
  c: Ctx,
  team: store.TeamRow,
  role: TeamRole,
  row: store.SessionRow,
): Promise<TeamSessionDetailDto> {
  const [names, room] = await Promise.all([
    userNames(c.env.ACCOUNTS, sessionPeople(row)),
    store.roomOf(c.env.DB, team.id, row.room_id),
  ]);
  // The room can only be missing if it was deleted a moment ago (its sessions went with it).
  if (!room) throw notFound("Session");
  return {
    team: { id: team.id, name: team.name },
    role,
    room: { id: room.id, name: room.name },
    session: sessionDto(row, names),
  };
}

async function sessionAccess(c: Ctx) {
  const { team, role } = await teamAccess(c);
  const sessionId = idParam(c, "sessionId", "Session");
  const row = await store.sessionOf(c.env.DB, team.id, sessionId);
  if (!row) throw notFound("Session");
  return { team, role, row };
}

/**
 * Deletes the team (while the caller is its owner; with `onlyIfSoleMember`, while they are its
 * only member) and closes its sockets: open sessions' channels and rooms' lobbies. False when
 * the condition no longer held.
 */
async function deleteTeamAndCloseRooms(
  c: Ctx,
  teamId: string,
  options: { onlyIfSoleMember?: boolean } = {},
): Promise<boolean> {
  const { deleted, openSessionIds, roomIds } = await store.deleteTeam(
    c.env.DB,
    teamId,
    c.var.user.id,
    options,
  );
  if (deleted) {
    await Promise.all([
      disconnectRooms(c.env, openSessionIds, null),
      disconnectLobbies(c.env, roomIds, null, CLOSE_CODES.roomGone),
    ]);
  }
  return deleted;
}

/**
 * Closes `userId`'s sockets in the team's live sessions and its rooms' lobbies (after they left
 * or were removed).
 */
async function disconnectMember(c: Ctx, teamId: string, userId: string): Promise<void> {
  const [live, roomIds] = await Promise.all([
    store.liveSessions(c.env.DB, teamId),
    store.activeRoomIds(c.env.DB, teamId),
  ]);
  await Promise.all([
    disconnectRooms(
      c.env,
      live.map((s) => s.id),
      userId,
    ),
    disconnectLobbies(c.env, roomIds, userId, CLOSE_CODES.removed),
  ]);
}

/** After a room was archived or deleted: end what was live there and close its lobby. */
async function closeRoomSockets(c: Ctx, roomId: string, sessionIds: string[]): Promise<void> {
  await disconnectRooms(c.env, sessionIds, null);
  await disconnectLobbies(c.env, [roomId], null, CLOSE_CODES.roomGone);
}

// --- Routes ---

export const teamRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get("/", async (c) => {
    const rows = await store.teamsOf(c.env.DB, c.var.user.id);
    return c.json<TeamSummaryDto[]>(
      rows.map((r) => ({
        id: r.id,
        name: r.name,
        role: r.role,
        memberCount: r.member_count,
        liveSessionCount: r.open_session_count,
        createdAt: r.created_at,
      })),
    );
  })
  .post("/", async (c) => {
    const name = nameField(await jsonBody(c), LIMITS.teamNameMax);
    const team: store.TeamRow = {
      id: crypto.randomUUID(),
      name,
      created_by: c.var.user.id,
      created_at: Date.now(),
    };
    const invite = newInvite();
    await store.createTeam(c.env.DB, team, invite, crypto.randomUUID());
    return c.json<CreateTeamResponse>({ team: await teamDetail(c, team, "owner"), invite }, 201);
  })
  .get("/:teamId", async (c) => {
    const { team, role } = await teamAccess(c);
    return c.json<TeamDetailDto>(await teamDetail(c, team, role));
  })
  .patch("/:teamId", async (c) => {
    const { team, role } = await managerAccess(c);
    const name = nameField(await jsonBody(c), LIMITS.teamNameMax);
    await store.renameTeam(c.env.DB, team.id, name);
    return c.json<TeamDetailDto>(await teamDetail(c, { ...team, name }, role));
  })
  .delete("/:teamId", async (c) => {
    const team = await ownerAccess(c);
    if (!(await deleteTeamAndCloseRooms(c, team.id))) {
      // Ownership moved (or the team went) since the check above
      await ownerAccess(c);
      throw conflict("The team changed. Reload and try again");
    }
    return c.body(null, 204);
  })
  // Invite link: every member sees it (GET /:teamId); the owner and admins regenerate it or turn
  // it off.
  .post("/:teamId/invite", async (c) => {
    const { team } = await managerAccess(c);
    const invite = newInvite();
    await store.setInvite(c.env.DB, team.id, invite.token, c.var.user.id, invite.createdAt);
    return c.json<InviteDto>(invite, 201);
  })
  .delete("/:teamId/invite", async (c) => {
    const { team } = await managerAccess(c);
    await store.deleteInvite(c.env.DB, team.id);
    return c.body(null, 204);
  })
  // Members.
  .post("/:teamId/leave", async (c) => {
    const { team, role } = await teamAccess(c);
    const userId = c.var.user.id;
    if (role === "owner") {
      // The last member leaving: the team goes. Conditional on still being the only member, so
      // someone accepting the invite meanwhile isn't joined to a team that is then deleted.
      if (await deleteTeamAndCloseRooms(c, team.id, { onlyIfSoleMember: true })) {
        return c.body(null, 204);
      }
      throw conflict("Make someone else the owner before leaving the team");
    }
    // Only while still not the owner: an ownership transfer to them may have just committed.
    if (!(await store.removeMember(c.env.DB, team.id, userId))) {
      const now = await store.memberRole(c.env.DB, team.id, userId);
      if (now === null) throw notFound("Team");
      throw conflict("Make someone else the owner before leaving the team");
    }
    await disconnectMember(c, team.id, userId);
    return c.body(null, 204);
  })
  .delete("/:teamId/members/:userId", async (c) => {
    const { team } = await managerAccess(c);
    const userId = idParam(c, "userId", "Member");
    if (userId === c.var.user.id) throw badRequest("Use leave to remove yourself");
    // Never the owner; an admin only while the caller may manage admins; and only while the
    // caller still has their role. Otherwise read again to say why.
    if (!(await store.removeMember(c.env.DB, team.id, userId, c.var.user.id))) {
      const { role } = await managerAccess(c);
      const target = await store.memberRole(c.env.DB, team.id, userId);
      if (target === null) throw notFound("Member");
      if (target === "owner") throw conflict("The team's owner can't be removed");
      if (!canManageAdmins(role)) throw forbidden(MANAGERS_ONLY);
      throw conflict("The team changed");
    }
    await disconnectMember(c, team.id, userId);
    return c.body(null, 204);
  })
  .post("/:teamId/members/:userId/make-owner", async (c) => {
    const team = await ownerAccess(c);
    const userId = idParam(c, "userId", "Member");
    if (userId === c.var.user.id) throw badRequest("You are already the owner");
    if (!(await store.transferOwnership(c.env.DB, team.id, c.var.user.id, userId))) {
      throw notFound("Member");
    }
    return c.json<TeamDetailDto>(await teamDetail(c, team, await callerRole(c, team.id)));
  })
  .post("/:teamId/members/:userId/make-admin", (c) => setAdmin(c, true))
  .post("/:teamId/members/:userId/remove-admin", (c) => setAdmin(c, false))
  // Voting types: every member sees what is on; owners and admins turn them on (PUT) and off
  // (DELETE); a saved type is first added by its creator (section 5 of custom-kinds-ux.md).
  .get("/:teamId/kinds", async (c) => {
    const { team } = await teamAccess(c);
    return c.json<TeamKindsDto>(await listTeamKinds(c, team.id));
  })
  .get("/:teamId/kinds/:kindId", async (c) => {
    const { team, role } = await teamAccess(c);
    return c.json<TeamKindViewDto>(await viewTeamKind(c, team.id, canManage(role)));
  })
  .put("/:teamId/kinds/:kindId", async (c) => {
    const { team, role } = await teamAccess(c);
    await setTeamKind(c, team, canManage(role), true);
    return c.body(null, 204);
  })
  .delete("/:teamId/kinds/:kindId", async (c) => {
    const { team, role } = await teamAccess(c);
    await setTeamKind(c, team, canManage(role), false);
    return c.body(null, 204);
  })
  // Rooms: any member creates and renames; the owner and admins archive, unarchive and delete.
  .post("/:teamId/rooms", async (c) => {
    const { team } = await teamAccess(c);
    const name = nameField(await jsonBody(c), LIMITS.roomNameMax);
    const row = {
      id: crypto.randomUUID(),
      team_id: team.id,
      name,
      created_by: c.var.user.id,
      created_at: Date.now(),
    };
    const failed = await store.createRoom(c.env.DB, row, LIMITS.roomsPerTeam);
    if (failed === "missing") throw notFound("Team");
    if (failed === "name_taken") throw nameTaken(name);
    if (failed === "room_limit") throw roomLimit();
    const created: store.RoomListRow = {
      ...row,
      archived_at: null,
      archived_by: null,
      session_count: 0,
      last_session_at: null,
    };
    // Nobody can be in a room that didn't exist a moment ago: no need to ask its lobby.
    return c.json<TeamRoomDto>(roomDto(created, null, new Map(), 0), 201);
  })
  .get("/:teamId/rooms/:roomId", async (c) => {
    const { team, role, room } = await roomAccess(c);
    const [dto, history] = await Promise.all([
      roomDetailDto(c, room),
      historyPage(c, room.id, null),
    ]);
    return c.json<TeamRoomDetailDto>({
      team: { id: team.id, name: team.name },
      role,
      room: dto,
      history,
    });
  })
  .patch("/:teamId/rooms/:roomId", async (c) => {
    const { team, role, room } = await roomAccess(c);
    const body = await jsonBody(c);
    const archived = body["archived"];
    if (archived !== undefined && typeof archived !== "boolean") {
      throw badRequest("archived must be true or false");
    }
    const name = body["name"] !== undefined ? nameField(body, LIMITS.roomNameMax) : undefined;
    if (name === undefined && archived === undefined) throw badRequest("Nothing to change");
    if (archived !== undefined && !canManage(role)) throw forbidden(MANAGERS_ONLY);
    const { DB } = c.env;
    const userId = c.var.user.id;
    if (name !== undefined) {
      const failed = await store.renameRoom(DB, team.id, room.id, name);
      if (failed === "missing") throw notFound("Room");
      if (failed === "name_taken") throw nameTaken(name);
    }
    let ended: string[] = [];
    let gone = false;
    if (archived === true) {
      const res = await store.archiveRoom(DB, team.id, room.id, userId, Date.now());
      if (!res.archived) {
        const now = await store.roomOf(DB, team.id, room.id);
        if (!now) throw notFound("Room");
        // Not archived by this call and not archived at all: the caller lost their role.
        if (now.archived_at === null) await managerAccess(c);
      }
      ended = res.endedSessionIds;
      gone = res.archived;
    } else if (archived === false) {
      const failed = await store.unarchiveRoom(DB, team.id, room.id, userId, LIMITS.roomsPerTeam);
      if (failed === "missing") {
        await managerAccess(c);
        throw notFound("Room");
      }
      if (failed === "name_taken") {
        const current = (await store.roomOf(DB, team.id, room.id))?.name ?? room.name;
        throw nameTaken(current, `Rename the other ${current} first`);
      }
      if (failed === "room_limit") throw roomLimit();
    }
    const updated = await store.roomOf(DB, team.id, room.id);
    if (!updated) throw notFound("Room");
    if (gone) await closeRoomSockets(c, room.id, ended);
    else if (name !== undefined && updated.archived_at === null) await refreshLobby(c.env, room.id);
    return c.json<TeamRoomDto>(await roomDetailDto(c, updated));
  })
  .delete("/:teamId/rooms/:roomId", async (c) => {
    const { team } = await managerAccess(c);
    const roomId = idParam(c, "roomId", "Room");
    const { deleted, liveSessionIds } = await store.deleteRoom(
      c.env.DB,
      team.id,
      roomId,
      c.var.user.id,
    );
    if (!deleted) {
      if (!(await store.roomOf(c.env.DB, team.id, roomId))) throw notFound("Room");
      // The caller lost their role since the check above
      await managerAccess(c);
      throw conflict("The team changed. Reload and try again");
    }
    await closeRoomSockets(c, roomId, liveSessionIds);
    return c.body(null, 204);
  })
  .get("/:teamId/rooms/:roomId/sessions", async (c) => {
    const { room } = await roomAccess(c);
    return c.json<SessionPageDto>(await historyPage(c, room.id, beforeQuery(c)));
  })
  // Sessions: any member starts, ends and resumes; one live session per room.
  .post("/:teamId/rooms/:roomId/sessions", async (c) => {
    const { team, room } = await roomAccess(c);
    const body = await jsonBody(c, { optional: true });
    const given = cleanName(body["name"]);
    if (given.length > LIMITS.sessionNameMax) nameField(body, LIMITS.sessionNameMax);
    const row: store.SessionRow = {
      id: crypto.randomUUID(),
      team_id: team.id,
      room_id: room.id,
      name: given || room.name,
      created_by: c.var.user.id,
      created_at: Date.now(),
      closed_at: null,
      closed_by: null,
    };
    const res = await store.startSession(c.env.DB, row);
    if (res.result === "missing") throw notFound("Room");
    if (res.result === "archived") throw roomArchived();
    const started = res.result === "started";
    if (started) await refreshLobby(c.env, room.id);
    const names = await userNames(c.env.ACCOUNTS, sessionPeople(res.session));
    return c.json<StartSessionResponse>(
      { session: sessionDto(res.session, names), started },
      started ? 201 : 200,
    );
  })
  // Removed with rooms: a tab still showing the old team page gets told to reload.
  .post("/:teamId/sessions", () => {
    throw new HttpError(410, ROOM_ERROR_CODES.gone, "Reload the page");
  })
  .get("/:teamId/sessions/:sessionId", async (c) => {
    const { team, role, row } = await sessionAccess(c);
    return c.json<TeamSessionDetailDto>(await sessionDetail(c, team, role, row));
  })
  .post("/:teamId/sessions/:sessionId/close", async (c) => {
    const { team, role, row } = await sessionAccess(c);
    const now = Date.now();
    const userId = c.var.user.id;
    const current = (await store.endSessionIfLive(c.env.DB, row.id, userId, now))
      ? { ...row, closed_at: now, closed_by: userId }
      : await reread(c, row);
    // Ended, by this request or an earlier one (unless resumed meanwhile): disconnect and
    // refresh either way, so pressing End again is a retry if a channel or the lobby didn't
    // answer the first time.
    if (current.closed_at !== null) {
      await disconnectRooms(c.env, [row.id], null);
      await refreshLobby(c.env, row.room_id);
    }
    return c.json<TeamSessionDetailDto>(await sessionDetail(c, team, role, current));
  })
  .post("/:teamId/sessions/:sessionId/reopen", async (c) => {
    const { team, role, row } = await sessionAccess(c);
    const result = await store.resumeSession(c.env.DB, row.id);
    if (result === "missing") throw notFound("Session");
    if (result === "archived") throw roomArchived();
    if (result === "busy") throw roomBusy();
    await refreshLobby(c.env, row.room_id);
    return c.json<TeamSessionDetailDto>(await sessionDetail(c, team, role, await reread(c, row)));
  });

/** The caller's role in the team now (404 if they left meanwhile). */
async function callerRole(c: Ctx, teamId: string): Promise<TeamRole> {
  const role = await store.memberRole(c.env.DB, teamId, c.var.user.id);
  if (role === null) throw notFound("Team");
  return role;
}

/**
 * make-admin / remove-admin: the caller must be allowed to manage admins (the owner or an admin);
 * the target is anyone in the team but the owner. Idempotent. 409 for the owner, 404 for someone who isn't in the team.
 */
async function setAdmin(c: Ctx, admin: boolean): Promise<Response> {
  const team = await adminsAccess(c);
  const userId = idParam(c, "userId", "Member");
  if (!(await store.setAdmin(c.env.DB, team.id, userId, c.var.user.id, admin))) {
    await adminsAccess(c);
    const target = await store.memberRole(c.env.DB, team.id, userId);
    if (target === null) throw notFound("Member");
    throw conflict(
      target === "owner" ? "The owner can't be made an admin or a member" : "The team changed",
    );
  }
  return c.json<TeamDetailDto>(await teamDetail(c, team, await callerRole(c, team.id)));
}

/** The session as it is now (404 if it went meanwhile, with its room). */
async function reread(c: Ctx, row: store.SessionRow): Promise<store.SessionRow> {
  const now = await store.sessionOf(c.env.DB, row.team_id, row.id);
  if (!now) throw notFound("Session");
  return now;
}

/**
 * Invite links (`/join/{token}` in the app). The token travels in the request body, never in a
 * URL, so it stays out of logs. Opening the join page only previews; joining is a POST.
 */
export const inviteRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .post("/preview", async (c) => {
    const token = tokenField(await jsonBody(c));
    const team = await store.teamByInvite(c.env.DB, token);
    if (!team) throw notFound("Invite");
    const [count, role] = await Promise.all([
      store.memberCount(c.env.DB, team.id),
      store.memberRole(c.env.DB, team.id, c.var.user.id),
    ]);
    return c.json<InvitePreviewDto>({
      teamId: team.id,
      teamName: team.name,
      memberCount: count,
      alreadyMember: role !== null,
    });
  })
  .post("/accept", async (c) => {
    const token = tokenField(await jsonBody(c));
    const team = await store.teamByInvite(c.env.DB, token);
    if (!team) throw notFound("Invite");
    const userId = c.var.user.id;
    // Inserted only while the invite still leads to this team (not regenerated, team not deleted)
    if (await store.addMemberByInvite(c.env.DB, team.id, token, userId, Date.now())) {
      return c.json<JoinTeamResponse>({ teamId: team.id, joined: true });
    }
    if ((await store.memberRole(c.env.DB, team.id, userId)) === null) throw notFound("Invite");
    return c.json<JoinTeamResponse>({ teamId: team.id, joined: false });
  });
