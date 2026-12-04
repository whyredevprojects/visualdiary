import { Injectable, InjectionToken, inject } from "@angular/core";
import { AuthService } from "../auth/auth.service";
import type {
  ApiErrorBody,
  AvailableKindsDto,
  CreateTeamResponse,
  CustomKindDto,
  InviteDto,
  InvitePreviewDto,
  JoinTeamResponse,
  MyKindsDto,
  SessionPageDto,
  StartSessionResponse,
  TeamDetailDto,
  TeamKindsDto,
  TeamKindViewDto,
  TeamRoomDetailDto,
  TeamRoomDto,
  TeamSessionDetailDto,
  TeamSummaryDto,
  UpdateRoomRequest,
} from "../shared/team-api";

/** `fetch`, swappable in tests. */
export const FETCH = new InjectionToken<typeof fetch>("FETCH", {
  providedIn: "root",
  factory: () => (input, init) => fetch(input, init),
});

/** An `/api` error (`status` 0: the request never reached the server). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** A message for the person, from anything a request threw. */
export function errorMessage(err: unknown): string {
  return err instanceof ApiError ? err.message : "Something went wrong. Try again.";
}

/** 404 from the API: no such team/session/invite, or the caller isn't a member. */
export const isNotFound = (err: unknown): boolean => err instanceof ApiError && err.status === 404;

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

const team = (teamId: string) => `/teams/${encodeURIComponent(teamId)}`;
const member = (teamId: string, userId: string) =>
  `${team(teamId)}/members/${encodeURIComponent(userId)}`;
const room = (teamId: string, roomId: string) =>
  `${team(teamId)}/rooms/${encodeURIComponent(roomId)}`;
const kind = (kindId: string) => `/kinds/${encodeURIComponent(kindId)}`;
const teamKind = (teamId: string, kindId: string) =>
  `${team(teamId)}/kinds/${encodeURIComponent(kindId)}`;
const session = (teamId: string, sessionId: string) =>
  `${team(teamId)}/sessions/${encodeURIComponent(sessionId)}`;

/** Planning Poker's `/api`: teams, invites, rooms, team sessions (types in `shared/team-api.ts`). */
@Injectable({ providedIn: "root" })
export class TeamApiService {
  private readonly fetch = inject(FETCH);
  private readonly auth = inject(AuthService);
  teams(): Promise<TeamSummaryDto[]> {
    return this.request("GET", "/teams");
  }

  createTeam(name: string): Promise<CreateTeamResponse> {
    return this.request("POST", "/teams", { name });
  }

  team(teamId: string): Promise<TeamDetailDto> {
    return this.request("GET", team(teamId));
  }

  renameTeam(teamId: string, name: string): Promise<TeamDetailDto> {
    return this.request("PATCH", team(teamId), { name });
  }

  deleteTeam(teamId: string): Promise<void> {
    return this.request("DELETE", team(teamId));
  }

  /** Replaces the team's invite link; the old one stops working. */
  regenerateInvite(teamId: string): Promise<InviteDto> {
    return this.request("POST", `${team(teamId)}/invite`);
  }

  leaveTeam(teamId: string): Promise<void> {
    return this.request("POST", `${team(teamId)}/leave`);
  }

  removeMember(teamId: string, userId: string): Promise<void> {
    return this.request("DELETE", member(teamId, userId));
  }

  /** Hands the team over; the caller stays in it as an admin. */
  makeOwner(teamId: string, userId: string): Promise<TeamDetailDto> {
    return this.request("POST", `${member(teamId, userId)}/make-owner`);
  }

  makeAdmin(teamId: string, userId: string): Promise<TeamDetailDto> {
    return this.request("POST", `${member(teamId, userId)}/make-admin`);
  }

  removeAdmin(teamId: string, userId: string): Promise<TeamDetailDto> {
    return this.request("POST", `${member(teamId, userId)}/remove-admin`);
  }

  createRoom(teamId: string, name: string): Promise<TeamRoomDto> {
    return this.request("POST", `${team(teamId)}/rooms`, { name });
  }

  /** A room with the first page of its history. */
  room(teamId: string, roomId: string): Promise<TeamRoomDetailDto> {
    return this.request("GET", room(teamId, roomId));
  }

  /** Rename (any member) and/or archive or unarchive (owner or admin). */
  updateRoom(teamId: string, roomId: string, change: UpdateRoomRequest): Promise<TeamRoomDto> {
    return this.request("PATCH", room(teamId, roomId), change);
  }

  /** Deletes the room and its sessions (owner or admin). */
  deleteRoom(teamId: string, roomId: string): Promise<void> {
    return this.request("DELETE", room(teamId, roomId));
  }

  /** A page of the room's ended sessions; `before` is the previous page's `nextBefore`. */
  roomSessions(teamId: string, roomId: string, before?: number): Promise<SessionPageDto> {
    const query = before === undefined ? "" : `?before=${encodeURIComponent(before)}`;
    return this.request("GET", `${room(teamId, roomId)}/sessions${query}`);
  }

  /**
   * Starts a session in the room, or answers with the one already live (`started: false`). An
   * empty name gets the server's default.
   */
  startSession(teamId: string, roomId: string, name?: string): Promise<StartSessionResponse> {
    const trimmed = name?.trim();
    return this.request(
      "POST",
      `${room(teamId, roomId)}/sessions`,
      trimmed ? { name: trimmed } : {},
    );
  }

  session(teamId: string, sessionId: string): Promise<TeamSessionDetailDto> {
    return this.request("GET", session(teamId, sessionId));
  }

  closeSession(teamId: string, sessionId: string): Promise<TeamSessionDetailDto> {
    return this.request("POST", `${session(teamId, sessionId)}/close`);
  }

  reopenSession(teamId: string, sessionId: string): Promise<TeamSessionDetailDto> {
    return this.request("POST", `${session(teamId, sessionId)}/reopen`);
  }

  // --- Saved voting types ---

  /** My voting types, and whether I may create another. */
  myKinds(): Promise<MyKindsDto> {
    return this.request("GET", "/kinds");
  }

  createKind(manifest: unknown): Promise<CustomKindDto> {
    return this.request("POST", "/kinds", { manifest });
  }

  /** One of my voting types (404 for anyone else's). */
  kind(kindId: string): Promise<CustomKindDto> {
    return this.request("GET", kind(kindId));
  }

  updateKind(kindId: string, manifest: unknown): Promise<CustomKindDto> {
    return this.request("PUT", kind(kindId), { manifest });
  }

  deleteKind(kindId: string): Promise<void> {
    return this.request("DELETE", kind(kindId));
  }

  /** The saved types a signed-in person's quick rooms offer (theirs, and their teams'). */
  availableKinds(): Promise<AvailableKindsDto> {
    return this.request("GET", "/kinds/available");
  }

  /** What the team's room picker offers: built-ins turned off, and saved types on, resolved. */
  teamKinds(teamId: string): Promise<TeamKindsDto> {
    return this.request("GET", `${team(teamId)}/kinds`);
  }

  /** A saved type the caller sees in the team, with its stages' JSON (the View dialog). */
  teamKind(teamId: string, kindId: string): Promise<TeamKindViewDto> {
    return this.request("GET", teamKind(teamId, kindId));
  }

  /**
   * Turns a voting type on or off in the team (owner or admin; a saved type's first time on is
   * its creator's). Idempotent.
   */
  setTeamKind(teamId: string, kindId: string, enabled: boolean): Promise<void> {
    return this.request(enabled ? "PUT" : "DELETE", teamKind(teamId, kindId));
  }

  /** The token goes in the body (never a URL), and previewing never joins. */
  previewInvite(token: string): Promise<InvitePreviewDto> {
    return this.request("POST", "/invites/preview", { token });
  }

  acceptInvite(token: string): Promise<JoinTeamResponse> {
    return this.request("POST", "/invites/accept", { token });
  }

  private async request<T>(method: Method, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetch(`/api${path}`, {
        method,
        credentials: "same-origin",
        headers: body === undefined ? {} : { "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ApiError(
        0,
        "network",
        "Couldn't reach the server. Check your connection and try again.",
      );
    }
    if (res.status === 204) return undefined as T;
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401) this.auth.markSignedOut();
      const error = (json as Partial<ApiErrorBody> | null)?.error;
      throw new ApiError(
        res.status,
        error?.code ?? `http_${res.status}`,
        error?.message ?? "Something went wrong. Try again.",
        error?.fields ?? {},
      );
    }
    return json as T;
  }
}
