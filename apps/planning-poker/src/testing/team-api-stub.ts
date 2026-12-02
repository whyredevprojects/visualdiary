import { vi } from "vitest";
import { ApiError, type TeamApiService } from "../app/services/team-api.service";
import type {
  MemberDto,
  TeamDetailDto,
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
    config: fn<"config">(),
    teams: fn<"teams">(),
    createTeam: fn<"createTeam">(),
    team: fn<"team">(),
    renameTeam: fn<"renameTeam">(),
    deleteTeam: fn<"deleteTeam">(),
    regenerateInvite: fn<"regenerateInvite">(),
    leaveTeam: fn<"leaveTeam">(),
    removeMember: fn<"removeMember">(),
    makeOwner: fn<"makeOwner">(),
    createSession: fn<"createSession">(),
    session: fn<"session">(),
    closeSession: fn<"closeSession">(),
    reopenSession: fn<"reopenSession">(),
    previewInvite: fn<"previewInvite">(),
    acceptInvite: fn<"acceptInvite">(),
  } satisfies ApiMethods;
}

export type TeamApiStub = ReturnType<typeof createTeamApiStub>;

export const notFound = () => new ApiError(404, "not_found", "Team not found");

export const TEAM_ID = "0b7c1f4e-2d3a-4c5b-8e9f-000000000001";
export const SESSION_ID = "0b7c1f4e-2d3a-4c5b-8e9f-000000000002";

export const member = (over: Partial<MemberDto> = {}): MemberDto => ({
  userId: ANN.id,
  name: ANN.name,
  email: ANN.email,
  role: "owner",
  joinedAt: 1,
  ...over,
});

export const teamSession = (over: Partial<TeamSessionDto> = {}): TeamSessionDto => ({
  id: SESSION_ID,
  teamId: TEAM_ID,
  name: "Sprint 42 refinement",
  roomName: `t-${SESSION_ID}`,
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
  openSessions: [],
  closedSessions: [],
  invite: { token: "tok", path: "/join/tok", createdAt: 5 },
  ...over,
});

export const sessionDetail = (
  session: Partial<TeamSessionDto> = {},
  role: "owner" | "member" = "member",
): TeamSessionDetailDto => ({
  team: { id: TEAM_ID, name: "Platform" },
  role,
  session: teamSession(session),
});
