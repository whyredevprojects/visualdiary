/** Today's timeline as positioned blocks (pure; drawn by features/now/Timeline.tsx). */

import type { TagDto, WorkDayDto } from "../api/common";
import type { Instant } from "../domain";

export interface TimelineBlock {
  key: string;
  kind: "work" | "lunch" | "away" | "untagged";
  start: Instant;
  end: Instant;
  label: string;
  tag: TagDto | undefined;
}

export function timelineBlocks(
  day: WorkDayDto,
  now: Instant,
  tags: readonly TagDto[],
): { blocks: TimelineBlock[]; from: Instant; to: Instant } | null {
  const rows = [
    ...day.segments.map((s) => ({ ...s, isWork: true as const })),
    ...day.absences.map((a) => ({ ...a, isWork: false as const })),
  ];
  if (rows.length === 0) return null;
  const endOf = (end: Instant | null) => end ?? Math.max(now, 0);
  const from = Math.min(...rows.map((r) => r.start));
  const to = Math.max(...rows.map((r) => endOf(r.end)), from + 60_000);
  const blocks = rows
    .map((r): TimelineBlock => {
      if (r.isWork) {
        return {
          key: r.id,
          kind: "work",
          start: r.start,
          end: endOf(r.end),
          label: "Work",
          tag: undefined,
        };
      }
      const tag = r.tagId ? tags.find((t) => t.id === r.tagId) : undefined;
      const kind = r.kind === "lunch" ? "lunch" : tag ? "away" : "untagged";
      const label = r.kind === "lunch" ? "Lunch" : (tag?.name ?? "Untagged");
      return { key: r.id, kind, start: r.start, end: endOf(r.end), label, tag };
    })
    .sort((a, b) => a.start - b.start);
  return { blocks, from, to };
}
