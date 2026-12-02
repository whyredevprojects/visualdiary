/** DTO → domain mapping, so the browser can recompute a day live. */

import type { WorkDay } from "../domain";
import type { WorkDayDto } from "./common";

export function toWorkDay(dto: WorkDayDto): WorkDay {
  return {
    date: dto.date,
    timeZone: dto.timeZone,
    targetMinutes: dto.targetMinutes,
    allowances: dto.allowances,
    segments: dto.segments.map((s) => ({
      id: s.id,
      start: s.start,
      end: s.end,
      needsReview: s.needsReview,
    })),
    absences: dto.absences.map((a) => ({
      id: a.id,
      start: a.start,
      end: a.end,
      kind: a.kind,
      tagId: a.tagId,
      allowanceId: a.allowanceId,
    })),
    override: dto.override,
    closedAt: dto.closedAt,
    shortfallTagId: dto.shortfallTagId,
  };
}
