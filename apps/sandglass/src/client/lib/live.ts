/**
 * Live day arithmetic in the browser (foundation-owned): recomputes a
 * WorkDayDto with the shared domain at the current instant, so the
 * countdown ticks without asking the server.
 */

import type { SettingsDto, WorkDayDto } from "../../shared/api";
import { toWorkDay } from "../../shared/api/convert";
import { computeDay, type DayTotals, type Instant } from "../../shared/domain";

export function liveTotals(
  dto: WorkDayDto,
  settings: Pick<SettingsDto, "maxSessionMinutes">,
  now: Instant,
): DayTotals {
  return computeDay(toWorkDay(dto), {
    now,
    dayEnd: dto.window.end,
    maxSessionMinutes: settings.maxSessionMinutes,
  });
}
