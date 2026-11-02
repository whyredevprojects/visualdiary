import type { SprintDto } from "../../shared/api-types";
import { addDays, type IsoDate, mondayOf } from "../../shared/dates";
import { DEFAULT_SPRINT_WEEKS } from "../../shared/domain";

/**
 * The sprint to open by default: the one running today, else the most
 * recent one that has started, else the next one coming up.
 */
export function pickCurrentSprint(
  sprints: readonly SprintDto[],
  today: IsoDate,
): SprintDto | undefined {
  const running = sprints.find((s) => s.startDate <= today && today <= addDays(s.endDate, 2));
  if (running) return running;
  const started = sprints
    .filter((s) => s.startDate <= today)
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
  if (started[0]) return started[0];
  return [...sprints].sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
}

/** Sensible defaults for the next sprint: right after the latest one. */
export function nextSprintDefaults(sprints: readonly SprintDto[], today: IsoDate) {
  const latest = [...sprints].sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
  const startDate = latest ? addDays(latest.endDate, 3) : mondayOf(today);
  const number = sprints.length + 1;
  return {
    name: `Sprint ${number}`,
    startDate,
    weeks: latest?.weeks ?? DEFAULT_SPRINT_WEEKS,
  };
}

export function isSprintRunning(sprint: SprintDto, today: IsoDate): boolean {
  return sprint.startDate <= today && today <= sprint.endDate;
}
