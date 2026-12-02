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

/** A team session's room: `t-{sessionId}`. Members only, while the session is open. */
export const TEAM_ROOM_PATTERN =
  /^t-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export const anonymousRoomName = (code: string): string => `planning-poker-${code}`;
export const teamRoomName = (sessionId: string): string => `t-${sessionId}`;

/** The session id of a team room name, or null if it isn't one. */
export function teamSessionIdOf(roomName: string): string | null {
  return TEAM_ROOM_PATTERN.exec(roomName)?.[1] ?? null;
}

/**
 * WebSocket close codes the server uses for team rooms. The client should stop reconnecting on
 * these (a reconnect would be refused at the upgrade anyway).
 */
export const CLOSE_CODES = {
  /** The session was closed (or its team deleted). */
  sessionClosed: 4410,
  /** The user was removed from the team, or left it. */
  removed: 4403,
  /** No authenticated user reached a team room (should not happen behind the Worker). */
  unauthorized: 4401,
} as const;

export const LIMITS = {
  teamNameMax: 60,
  sessionNameMax: 80,
  /** Closed sessions listed on the team page (most recently closed first). */
  closedSessionsListed: 20,
} as const;

export type TeamRole = "owner" | "member";

export interface ApiErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}

/** GET /api/config (public). */
export interface PublicConfigDto {
  turnstileSiteKey: string | null;
}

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
  openSessionCount: number;
  createdAt: number;
}

export interface MemberDto {
  userId: string;
  name: string;
  email: string;
  role: TeamRole;
  joinedAt: number;
}

export interface TeamSessionDto {
  id: string;
  teamId: string;
  name: string;
  /** The PartyServer room to connect to (`t-{id}`). */
  roomName: string;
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
  /** Newest first. */
  openSessions: TeamSessionDto[];
  /** Most recently closed first, at most LIMITS.closedSessionsListed. */
  closedSessions: TeamSessionDto[];
  /**
   * Whether an invite link is active. The token itself is only returned when it is created
   * (team creation, regenerate): only its hash is stored.
   */
  invite: { createdAt: number } | null;
}

/** A freshly generated invite link. Share `${origin}${path}`. */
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

/** GET /api/teams/:teamId/sessions/:sessionId (and the close / reopen responses). */
export interface TeamSessionDetailDto {
  team: { id: string; name: string };
  role: TeamRole;
  session: TeamSessionDto;
}
