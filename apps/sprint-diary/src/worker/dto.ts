/** Mapping from database rows to API response shapes. */

import type { EntryDto, LinkDto, SentimentCounts, SprintDto } from "../shared/api-types";
import { sprintEndDate } from "../shared/dates";
import type { entries, links, sprints } from "./db/schema";

export function toSprintDto(
  row: typeof sprints.$inferSelect,
  counts: SentimentCounts = { good: 0, neutral: 0, bad: 0 },
): SprintDto {
  return {
    id: row.id,
    teamId: row.teamId,
    name: row.name,
    startDate: row.startDate,
    endDate: sprintEndDate(row.startDate, row.weeks),
    weeks: row.weeks,
    counts,
  };
}

export function toEntryDto(row: typeof entries.$inferSelect): EntryDto {
  return {
    id: row.id,
    sprintId: row.sprintId,
    authorId: row.authorId,
    startDate: row.startDate,
    endDate: row.endDate,
    text: row.text,
    sentiment: row.sentiment,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toLinkDto(row: typeof links.$inferSelect): LinkDto {
  return {
    id: row.id,
    sprintId: row.sprintId,
    fromEntryId: row.fromEntryId,
    toEntryId: row.toEntryId,
    createdAt: row.createdAt,
  };
}
