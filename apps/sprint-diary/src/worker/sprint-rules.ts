/** Business rules for sprint date ranges and the entries inside them. */

import { badRequest, conflict } from "@workspace/accounts/server";
import type { IsoDate } from "../shared/dates";
import { sprintDays, sprintEndDate } from "../shared/dates";

export interface SprintRange {
  id?: string;
  startDate: IsoDate;
  weeks: number;
}

export function rangesOverlap(a: SprintRange, b: SprintRange): boolean {
  return (
    a.startDate <= sprintEndDate(b.startDate, b.weeks) &&
    b.startDate <= sprintEndDate(a.startDate, a.weeks)
  );
}

/** Sprints in a team may not overlap, so "the current sprint" is unambiguous. */
export function assertNoOverlap(candidate: SprintRange, existing: readonly SprintRange[]): void {
  const clash = existing.find((s) => s.id !== candidate.id && rangesOverlap(candidate, s));
  if (clash) throw conflict("This sprint overlaps another sprint in the team");
}

/** Entries must start and end on a weekday inside the sprint. */
export function assertEntryDates(sprint: SprintRange, startDate: IsoDate, endDate: IsoDate): void {
  if (startDate > endDate) {
    throw badRequest("End day must not be before start day", {
      endDate: "End day must not be before start day",
    });
  }
  const days = new Set(sprintDays(sprint.startDate, sprint.weeks));
  if (!days.has(startDate))
    throw badRequest("Start day is not a day of this sprint", { startDate: "Not in this sprint" });
  if (!days.has(endDate))
    throw badRequest("End day is not a day of this sprint", { endDate: "Not in this sprint" });
}
