// The Worker's /api contract for accounts and teams, shared by the Angular app and party/api.
// Times are Unix epoch milliseconds. Errors are `ApiErrorBody` with the HTTP status.

/** The PartyServer party (Durable Object namespace) every room lives in. */
export const PARTY = "planning-poker";

/** Anonymous quick rooms: `planning-poker-{code}`, code = 6 of A-Z / 0-9. No sign-in. */
export const ANONYMOUS_ROOM_PATTERN = /^planning-poker-[A-Z0-9]{6}$/;

/** An anonymous room code: 6 of A-Z / 0-9. The Worker refuses any other room name. */
export const ROOM_CODE_PATTERN = /^[A-Z0-9]{6}$/;

/**
 * A typed or linked room code as the Worker expects it (trimmed, uppercase), or null when it
 * can't be one. Hand-typed lowercase links (/room/abc123) keep working.
 */
export function normaliseRoomCode(input: string): string | null {
  const code = input.trim().toUpperCase();
  return ROOM_CODE_PATTERN.test(code) ? code : null;
}

/** Ids the Worker generates (teams, sessions): lowercase UUIDs. */
export const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * A team session's channel (its Durable Object name in PARTY): `t-{sessionId}`. Members only,
 * while the session is live.
 */
export const SESSION_CHANNEL_PATTERN =
  /^t-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export const anonymousRoomName = (code: string): string => `planning-poker-${code}`;
export const sessionChannelName = (sessionId: string): string => `t-${sessionId}`;

/** The session id of a session channel name, or null if it isn't one. */
export function sessionIdOfChannel(channel: string): string | null {
  return SESSION_CHANNEL_PATTERN.exec(channel)?.[1] ?? null;
}

/**
 * The PartyServer party (Durable Object namespace) of room lobbies, class `RoomLobby`. A lobby
 * socket connects to `/parties/room-lobby/{lobbyChannelName(roomId)}`.
 */
export const LOBBY_PARTY = "room-lobby";

/**
 * A team room's lobby channel (its Durable Object name in LOBBY_PARTY): `r-{roomId}`. Members
 * only, while the room exists and is not archived.
 */
export const LOBBY_CHANNEL_PATTERN =
  /^r-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export const lobbyChannelName = (roomId: string): string => `r-${roomId}`;

/** The room id of a lobby channel name, or null if it isn't one. */
export function roomIdOfLobbyChannel(channel: string): string | null {
  return LOBBY_CHANNEL_PATTERN.exec(channel)?.[1] ?? null;
}

/**
 * WebSocket close codes the server uses for session channels and lobbies. The client should stop
 * reconnecting on these (a reconnect would be refused at the upgrade anyway) and ask the API
 * what happened.
 */
export const CLOSE_CODES = {
  /** Session channel: the session was ended (or its team deleted). */
  sessionClosed: 4410,
  /** Session channel or lobby: the user was removed from the team, or left it. */
  removed: 4403,
  /** No authenticated user reached a session channel or lobby (should not happen behind the Worker). */
  unauthorized: 4401,
  /** Lobby: the room was archived or deleted, or its team deleted. */
  roomGone: 4404,
} as const;

export const LIMITS = {
  teamNameMax: 60,
  sessionNameMax: 80,
  /**
   * Closed sessions listed on the team page (most recently closed first).
   * @deprecated Goes with `TeamDetailDto.closedSessions`; history is paged by `sessionsPerPage`.
   */
  closedSessionsListed: 20,
  /** Room names: 1–40 characters after trimming and collapsing inner whitespace. */
  roomNameMax: 40,
  /** Non-archived rooms per team. */
  roomsPerTeam: 30,
  /** Ended sessions per page of a room's history (`SessionPageDto`). */
  sessionsPerPage: 20,
} as const;

/**
 * A member's role. One owner per team; any of the others can be admins. An admin can do what the
 * owner can, except deleting the team, changing its owner and managing admins.
 */
export type TeamRole = "owner" | "admin" | "member";

/** Owner or admin: renames the team, manages the invite link, members, rooms and voting types. */
export const canManage = (role: TeamRole): boolean => role !== "member";

/**
 * Who makes, unmakes and removes admins: the owner and admins (the owner's decision on open
 * question 1 of custom-kinds-ux.md). Nobody can act on the owner. The Worker's SQL says the same
 * in `CALLER_MANAGES_ADMINS` (party/api/store.ts).
 */
export const canManageAdmins = (role: TeamRole): boolean => role !== "member";

export interface ApiErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}

/**
 * `ApiErrorBody.error.code` values of the room endpoints (section 7 of
 * docs/planning-poker/rooms-ux.md), besides the generic ones (`not_found`, `forbidden`,
 * `bad_request`, `conflict`, ...).
 */
export const ROOM_ERROR_CODES = {
  /**
   * 409 on POST /teams/:id/rooms, and on PATCH …/rooms/:roomId with `name` or with
   * `archived: false` (unarchive): another non-archived room of the team has that name
   * (case-insensitive). `fields.name` holds the message for the form.
   */
  nameTaken: "name_taken",
  /** 409 on POST /teams/:id/rooms (and unarchive): the team has LIMITS.roomsPerTeam active rooms. */
  roomLimit: "room_limit",
  /** 409 on starting or resuming a session in an archived room. */
  roomArchived: "room_archived",
  /** 409 on POST …/sessions/:sid/reopen while the session's room has another live session. */
  roomBusy: "room_busy",
  /** 410 on the removed POST /teams/:id/sessions (stale tabs); message "Reload the page". */
  gone: "gone",
} as const;

export type RoomErrorCode = (typeof ROOM_ERROR_CODES)[keyof typeof ROOM_ERROR_CODES];

export interface UserDto {
  id: string;
  email: string;
  name: string;
}

/** GET /api/me. */
export interface MeDto {
  user: UserDto;
}

/** An item of GET /api/teams. */
export interface TeamSummaryDto {
  id: string;
  name: string;
  /** The caller's role. */
  role: TeamRole;
  memberCount: number;
  /** Live sessions in the team's rooms (one per room at most). */
  liveSessionCount: number;
  createdAt: number;
}

export interface MemberDto {
  userId: string;
  /** The account's current name (from the accounts service), or "Former account". */
  name: string;
  role: TeamRole;
  joinedAt: number;
}

/**
 * One session (a sitting of estimation in a room).
 */
export interface TeamSessionDto {
  id: string;
  teamId: string;
  /** The room the session belongs to. */
  roomId: string;
  name: string;
  /** The session channel to connect to in PARTY: `sessionChannelName(id)` (`t-{id}`). */
  channel: string;
  createdBy: string;
  /** Null if that account no longer exists. */
  createdByName: string | null;
  createdAt: number;
  /** Null while open. */
  closedAt: number | null;
  closedBy: string | null;
  closedByName: string | null;
  /**
   * Distinct signed-in people connected right now (open sessions on the team page only);
   * null when not counted or unavailable.
   */
  participants: number | null;
}

/** GET /api/teams/:teamId. */
export interface TeamDetailDto {
  id: string;
  name: string;
  createdAt: number;
  /** The caller's role. */
  role: TeamRole;
  members: MemberDto[];
  /** The team's non-archived rooms, by name (case-insensitive). */
  rooms: TeamRoomDto[];
  /** The team's archived rooms, by name; their `liveSession` is always null. */
  archivedRooms: TeamRoomDto[];
  /**
   * Newest first.
   * @deprecated Replaced by `rooms[].liveSession`; removed once the team page uses rooms.
   */
  openSessions: TeamSessionDto[];
  /**
   * Most recently closed first, at most LIMITS.closedSessionsListed.
   * @deprecated Replaced by a room's paged history; removed once the team page uses rooms.
   */
  closedSessions: TeamSessionDto[];
  /** The team's current invite link (any member may share it), or null when it is turned off. */
  invite: InviteDto | null;
}

/** A team's invite link. Share `${origin}${path}`. */
export interface InviteDto {
  token: string;
  /** `/join/{token}` */
  path: string;
  createdAt: number;
}

/** POST /api/teams → 201. */
export interface CreateTeamResponse {
  team: TeamDetailDto;
  invite: InviteDto;
}

/** POST /api/invites/preview. */
export interface InvitePreviewDto {
  teamId: string;
  teamName: string;
  memberCount: number;
  alreadyMember: boolean;
}

/** POST /api/invites/accept. */
export interface JoinTeamResponse {
  teamId: string;
  /** False when the caller was already a member. */
  joined: boolean;
}

/**
 * GET /api/teams/:teamId/sessions/:sessionId (and the close / reopen responses).
 */
export interface TeamSessionDetailDto {
  team: { id: string; name: string };
  role: TeamRole;
  /** The session's room (the `/team/:teamId/session/:sessionId` redirect route needs it). */
  room: { id: string; name: string };
  session: TeamSessionDto;
}

// --- Rooms ---
//
// Endpoints of the rooms contract. Under /api: 401 signed out, 404 not a member or no such room,
// 403 for a member where the owner or an admin is needed.
//   GET    /teams/:id                               member  TeamDetailDto (with rooms)
//   POST   /teams                                   anyone  CreateTeamResponse; also creates "General"
//   POST   /teams/:id/rooms                         member  201 TeamRoomDto; 409 name_taken | room_limit
//   GET    /teams/:id/rooms/:roomId                 member  TeamRoomDetailDto
//   PATCH  /teams/:id/rooms/:roomId                 member (name) / owner, admin (archived)
//                                                           TeamRoomDto
//   DELETE /teams/:id/rooms/:roomId                 owner, admin  204 (sessions go with it)
//   GET    /teams/:id/rooms/:roomId/sessions?before= member SessionPageDto
//   POST   /teams/:id/rooms/:roomId/sessions        member  201 / 200 StartSessionResponse;
//                                                           409 room_archived
//   GET    /teams/:id/sessions/:sid                 member  TeamSessionDetailDto (+ room)
//   POST   /teams/:id/sessions/:sid/close           member  TeamSessionDetailDto; refreshes the lobby
//   POST   /teams/:id/sessions/:sid/reopen          member  TeamSessionDetailDto;
//                                                           409 room_busy | room_archived
//   POST   /teams/:id/sessions                      —       410 gone ("Reload the page")

/** A team room: a permanent place in a team with its own link, lobby and session history. */
export interface TeamRoomDto {
  id: string;
  teamId: string;
  /** 1–LIMITS.roomNameMax characters, trimmed, inner whitespace collapsed. */
  name: string;
  createdAt: number;
  /** Null while the room is active. */
  archivedAt: number | null;
  /** The live session, or null (lobby). Always null for an archived room. */
  liveSession: TeamSessionDto | null;
  /**
   * Distinct people connected to the room right now (lobby or session, so everyone on the room
   * page), from the room's lobby. Null if unavailable (the lobby didn't answer, or not counted,
   * e.g. archived rooms).
   */
  present: number | null;
  /** Ended sessions of the room. */
  sessionCount: number;
  /** The latest `closedAt` of the room's sessions, or null when none has ended. */
  lastSessionAt: number | null;
}

/** One page of a room's history: ended sessions, by `closedAt` descending (then id). */
export interface SessionPageDto {
  /** At most LIMITS.sessionsPerPage. */
  sessions: TeamSessionDto[];
  /**
   * Pass as `?before=` to get the next page (the last session's `closedAt`), or null when this
   * is the last page.
   */
  nextBefore: number | null;
}

/** GET /api/teams/:teamId/rooms/:roomId. */
export interface TeamRoomDetailDto {
  team: { id: string; name: string };
  /** The caller's role. */
  role: TeamRole;
  room: TeamRoomDto;
  /** The first page of the room's history. */
  history: SessionPageDto;
}

/** POST /api/teams/:teamId/rooms → 201 `TeamRoomDto`. */
export interface CreateRoomRequest {
  name: string;
}

/**
 * PATCH /api/teams/:teamId/rooms/:roomId → `TeamRoomDto`. Any member may rename (`name`); the
 * owner and admins may archive or unarchive (`archived`).
 */
export interface UpdateRoomRequest {
  name?: string;
  archived?: boolean;
}

/**
 * POST /api/teams/:teamId/rooms/:roomId/sessions. An empty or missing name gets the server
 * default, the room's name; the client normally sends `{room name} · {day month}`.
 */
export interface StartSessionRequest {
  name?: string;
}

/**
 * POST /api/teams/:teamId/rooms/:roomId/sessions: 201 with `started: true` when this request
 * started the session, or 200 with `started: false` and the session that was already live.
 */
export interface StartSessionResponse {
  session: TeamSessionDto;
  started: boolean;
}
