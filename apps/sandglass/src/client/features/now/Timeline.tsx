/**
 * Today's timeline: a bar from the first clock-in to now (or the last
 * clock-out), work in the work colour, lunch hatched spark, absences in
 * their tag colour, untagged dashed. Tap a block to edit the day.
 */

import type { CSSProperties } from "react";
import { Link } from "react-router";
import type { SettingsDto, TagDto, WorkDayDto } from "../../../shared/api/common";
import { formatClock, formatDurationHm, type Instant } from "../../../shared/domain";
import { timelineBlocks } from "../../../shared/now/timeline";
import { paths } from "../../paths";

export function Timeline({
  day,
  now,
  tags,
  settings,
}: {
  day: WorkDayDto;
  now: Instant;
  tags: readonly TagDto[];
  settings: SettingsDto;
}) {
  const data = timelineBlocks(day, now, tags);
  if (!data) return null;
  const { blocks, from, to } = data;
  const span = to - from;
  const clock = (at: Instant) => formatClock(at, day.timeZone, settings.display.clockFormat);
  return (
    <section className="sg-now-timeline wa-stack wa-gap-2xs" aria-label="Today's timeline">
      <ol className="sg-now-track wa-list-plain">
        {blocks.map((b) => (
          <li
            key={b.key}
            className={`sg-now-block sg-now-block-${b.kind}`}
            style={
              {
                "--sg-now-left": `${((b.start - from) / span) * 100}%`,
                "--sg-now-width": `${Math.max(0.5, ((b.end - b.start) / span) * 100)}%`,
                ...(b.tag ? { "--sg-now-tag": `var(--sg-${b.tag.color})` } : {}),
              } as CSSProperties
            }
          >
            <Link
              to={paths.day(day.date)}
              className="sg-now-block-link"
              aria-label={`${b.label} ${clock(b.start)} to ${clock(b.end)}, ${formatDurationHm(b.end - b.start)}. Edit the day.`}
              title={`${b.label} ${clock(b.start)}–${clock(b.end)}`}
            ></Link>
          </li>
        ))}
      </ol>
      <div className="wa-split wa-caption-s sg-quiet">
        <span>{clock(from)}</span>
        <span>{clock(to)}</span>
      </div>
    </section>
  );
}
