import { vi } from "vitest";
import { ApiError, type TeamApiService } from "../app/services/team-api.service";
import type {
  MemberDto,
  SessionPageDto,
  TeamDetailDto,
  TeamRole,
  TeamRoomDetailDto,
  TeamRoomDto,
  TeamSessionDetailDto,
  TeamSessionDto,
} from "../app/shared/team-api";
import { ANN } from "./fake-auth";

type ApiMethods = {
  [K in keyof TeamApiService as TeamApiService[K] extends (...a: never[]) => unknown
    ? K
    : never]: TeamApiService[K];
};

/** Every TeamApiService method as a mock (each rejects until a test says otherwise). */
export function createTeamApiStub() {
  const fn = <K extends keyof ApiMethods>() =>
    vi.fn<ApiMethods[K]>((() => Promise.reject(new Error("not stubbed"))) as never);
  return {
    teams: fn<"teams">(),
    createTeam: fn<"createTeam">(),
    team: fn<"team">(),
    renameTeam: fn<"renameTeam">(),
    deleteTeam: fn<"deleteTeam">(),
    regenerateInvite: fn<"regenerateInvite">(),
    leaveTeam: fn<"leaveTeam">(),
    removeMember: fn<"removeMember">(),
    makeOwner: fn<"makeOwner">(),
    makeAdmin: fn<"makeAdmin">(),
    removeAdmin: fn<"removeAdmin">(),
    createRoom: fn<"createRoom">(),
    room: fn<"room">(),
    updateRoom: fn<"updateRoom">(),
    deleteRoom: fn<"deleteRoom">(),
    roomSessions: fn<"roomSessions">(),
    startSession: fn<"startSession">(),
    session: fn<"session">(),
    closeSession: fn<"closeSession">(),
    reopenSession: fn<"reopenSession">(),
    myKinds: fn<"myKinds">(),
    createKind: fn<"createKind">(),
    kind: fn<"kind">(),
    updateKind: fn<"updateKind">(),
    deleteKind: fn<"deleteKind">(),
    teamKinds: fn<"teamKinds">(),
    teamKind: fn<"teamKind">(),
    availableKinds: fn<"availableKinds">(),
    setTeamKind: fn<"setTeamKind">(),
    previewInvite: fn<"previewInvite">(),
    acceptInvite: fn<"acceptInvite">(),
  } satisfies ApiMethods;
}

export type TeamApiStub = ReturnType<typeof createTeamApiStub>;

export const notFound = () => new ApiError(404, "not_found", "Team not found");

export const TEAM_ID = "0b7c1f4e-2d3a-4c5b-8e9f-000000000001";
export const SESSION_ID = "0b7c1f4e-2d3a-4c5b-8e9f-000000000002";
export const ROOM_ID = "0b7c1f4e-2d3a-4c5b-8e9f-000000000003";

export const member = (over: Partial<MemberDto> = {}): MemberDto => ({
  userId: ANN.id,
  name: ANN.name,
  role: "owner",
  joinedAt: 1,
  ...over,
});

export const teamSession = (over: Partial<TeamSessionDto> = {}): TeamSessionDto => ({
  id: SESSION_ID,
  teamId: TEAM_ID,
  roomId: ROOM_ID,
  name: "Sprint 42 refinement",
  channel: `t-${SESSION_ID}`,
  createdBy: ANN.id,
  createdByName: ANN.name,
  createdAt: 10,
  closedAt: null,
  closedBy: null,
  closedByName: null,
  participants: null,
  ...over,
});

export const teamDetail = (over: Partial<TeamDetailDto> = {}): TeamDetailDto => ({
  id: TEAM_ID,
  name: "Platform",
  createdAt: 1,
  role: "owner",
  members: [member()],
  rooms: [],
  archivedRooms: [],
  openSessions: [],
  closedSessions: [],
  invite: { token: "tok", path: "/join/tok", createdAt: 5 },
  kinds: [],
  ...over,
});

export const sessionDetail = (
  session: Partial<TeamSessionDto> = {},
  role: TeamRole = "member",
): TeamSessionDetailDto => ({
  team: { id: TEAM_ID, name: "Platform" },
  role,
  room: { id: ROOM_ID, name: "General" },
  session: teamSession(session),
});

/** A room of the test team ("Checkout", lobby, no sessions yet) with overrides. */
export const teamRoom = (over: Partial<TeamRoomDto> = {}): TeamRoomDto => ({
  id: ROOM_ID,
  teamId: TEAM_ID,
  name: "Checkout",
  createdAt: 1,
  archivedAt: null,
  liveSession: null,
  present: null,
  sessionCount: 0,
  lastSessionAt: null,
  ...over,
});

/** A page of history (the last page unless `nextBefore` says otherwise). */
export const sessionPage = (
  sessions: TeamSessionDto[] = [],
  nextBefore: number | null = null,
): SessionPageDto => ({ sessions, nextBefore });

/** GET …/rooms/:roomId for the test team's room. */
export const roomDetail = (
  room: Partial<TeamRoomDto> = {},
  history: SessionPageDto = sessionPage(),
  role: TeamRole = "member",
): TeamRoomDetailDto => ({
  team: { id: TEAM_ID, name: "Platform" },
  role,
  room: teamRoom(room),
  history,
});
