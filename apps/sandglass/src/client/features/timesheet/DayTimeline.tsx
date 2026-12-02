/**
 * A day as one horizontal bar from first clock-in to last clock-out (or
 * now): work in the work colour, lunch hatched, other time away in its
 * tag's colour. Used large on the day view and small in History's list.
 */

import type { CSSProperties } from "react";
import type { TagDto, WorkDayDto } from "../../../shared/api";
import { formatClock, formatDurationHm, type Instant } from "../../../shared/domain";

interface Block {
  key: string;
  start: Instant;
  end: Instant;
  kind: "work" | "lunch" | "away";
  color: string | null;
  label: string;
}

function blocksOf(
  day: WorkDayDto,
  now: Instant,
  tags: ReadonlyMap<string, TagDto>,
  clock: "24" | "12",
): Block[] {
  const end = (e: Instant | null) => e ?? Math.max(now, 0);
  const span = (s: Instant, e: Instant) =>
    `${formatClock(s, day.timeZone, clock)}–${formatClock(e, day.timeZone, clock)}`;
  const out: Block[] = [];
  for (const s of day.segments) {
    const e = Math.min(end(s.end), day.window.end);
    out.push({
      key: s.id,
      start: s.start,
      end: e,
      kind: "work",
      color: null,
      label: `Work ${span(s.start, e)}`,
    });
  }
  for (const a of day.absences) {
    if (day.totals.droppedAbsenceIds.includes(a.id)) continue;
    const e = Math.min(end(a.end), day.window.end);
    const tag = a.tagId ? tags.get(a.tagId) : undefined;
    out.push({
      key: a.id,
      start: a.start,
      end: e,
      kind: a.kind === "lunch" ? "lunch" : "away",
      color: tag ? `var(--sg-${tag.color})` : null,
      label: `${tag?.name ?? "Away"} ${span(a.start, e)} (${formatDurationHm(e - a.start)})`,
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

export function DayTimeline({
  day,
  now,
  tags,
  clock,
  size = "m",
}: {
  day: WorkDayDto;
  now: Instant;
  tags: readonly TagDto[];
  clock: "24" | "12";
  size?: "s" | "m";
}) {
  const tagMap = new Map(tags.map((t) => [t.id, t]));
  const blocks = blocksOf(day, now, tagMap, clock);
  const first = blocks[0];
  if (!first) return null;
  const from = first.start;
  const to = Math.max(...blocks.map((b) => b.end));
  const total = Math.max(1, to - from);
  return (
    <div className={`sg-timesheet-timeline sg-timesheet-timeline-${size}`}>
      <div
        className="sg-timesheet-timeline-track"
        role="img"
        aria-label={blocks.map((b) => b.label).join(", ")}
      >
        {blocks.map((b) => (
          <span
            key={b.key}
            className={`sg-timesheet-block sg-timesheet-block-${b.kind}`}
            title={b.label}
            style={
              {
                "--sg-timesheet-left": `${((b.start - from) / total) * 100}%`,
                "--sg-timesheet-width": `${(Math.max(0, b.end - b.start) / total) * 100}%`,
                ...(b.color ? { "--sg-timesheet-color": b.color } : {}),
              } as CSSProperties
            }
          ></span>
        ))}
      </div>
      {size === "m" ? (
        <div className="wa-split wa-caption-s sg-quiet">
          <span>{formatClock(from, day.timeZone, clock)}</span>
          <span>{formatClock(to, day.timeZone, clock)}</span>
        </div>
      ) : null}
    </div>
  );
}
