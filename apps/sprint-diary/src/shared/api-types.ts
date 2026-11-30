/**
 * Response shapes returned by the API (JSON over the wire).
 * Timestamps are milliseconds since the Unix epoch.
 */

import type { IsoDate } from "./dates";
import type { Sentiment, TeamRole } from "./domain";

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    /** Field-level messages for validation errors, keyed by dotted path. */
    fields?: Record<string, string>;
  };
}

export interface UserDto {
  id: string;
  email: string;
  name: string;
}

export interface TeamSummaryDto {
  id: string;
  name: string;
  role: TeamRole;
}

export interface MeDto {
  user: UserDto;
  teams: TeamSummaryDto[];
}

export interface MemberDto {
  userId: string;
  name: string;
  email: string;
  role: TeamRole;
  joinedAt: number;
}

export interface TeamDetailDto {
  id: string;
  name: string;
  role: TeamRole;
  /** Only visible to admins. */
  inviteCode: string | null;
  members: MemberDto[];
}

export type SentimentCounts = Record<Sentiment, number>;

export interface SprintDto {
  id: string;
  teamId: string;
  name: string;
  startDate: IsoDate;
  endDate: IsoDate;
  weeks: number;
  counts: SentimentCounts;
}

export interface PersonDto {
  id: string;
  name: string;
  /** False when the person has left the team but still has entries here. */
  isMember: boolean;
}

export interface EntryDto {
  id: string;
  sprintId: string;
  authorId: string;
  startDate: IsoDate;
  endDate: IsoDate;
  text: string;
  sentiment: Sentiment;
  createdAt: number;
  updatedAt: number;
}

export interface LinkDto {
  id: string;
  sprintId: string;
  fromEntryId: string;
  toEntryId: string;
  createdAt: number;
}

export interface BoardDto {
  team: { id: string; name: string; role: TeamRole };
  sprint: SprintDto;
  people: PersonDto[];
  entries: EntryDto[];
  links: LinkDto[];
}

export interface InvitePreviewDto {
  teamId: string;
  teamName: string;
  alreadyMember: boolean;
}

export interface PublicConfigDto {
  /** Set when sign-up and emailed links require a Turnstile check. */
  turnstileSiteKey: string | null;
}
