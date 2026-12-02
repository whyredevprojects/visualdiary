import { Injectable, InjectionToken, inject } from "@angular/core";
import { AuthService } from "../auth/auth.service";
import type {
  ApiErrorBody,
  CreateTeamResponse,
  InviteDto,
  InvitePreviewDto,
  JoinTeamResponse,
  PublicConfigDto,
  TeamDetailDto,
  TeamSessionDetailDto,
  TeamSummaryDto,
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

type Method = "GET" | "POST" | "PATCH" | "DELETE";

const team = (teamId: string) => `/teams/${encodeURIComponent(teamId)}`;
const session = (teamId: string, sessionId: string) =>
  `${team(teamId)}/sessions/${encodeURIComponent(sessionId)}`;

/** Planning Poker's `/api`: teams, invites, team sessions (types in `shared/team-api.ts`). */
@Injectable({ providedIn: "root" })
export class TeamApiService {
  private readonly fetch = inject(FETCH);
  private readonly auth = inject(AuthService);
  private configRequest: Promise<PublicConfigDto> | null = null;

  /** Public runtime configuration, fetched once (retried after a failure). */
  config(): Promise<PublicConfigDto> {
    this.configRequest ??= this.request<PublicConfigDto>("GET", "/config").catch((err) => {
      this.configRequest = null;
      throw err;
    });
    return this.configRequest;
  }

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
    return this.request("DELETE", `${team(teamId)}/members/${encodeURIComponent(userId)}`);
  }

  makeOwner(teamId: string, userId: string): Promise<TeamDetailDto> {
    return this.request("POST", `${team(teamId)}/members/${encodeURIComponent(userId)}/make-owner`);
  }

  createSession(teamId: string, name: string): Promise<TeamSessionDetailDto> {
    return this.request("POST", `${team(teamId)}/sessions`, { name });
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
