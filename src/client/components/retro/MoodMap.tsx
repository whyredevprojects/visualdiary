import { type CSSProperties, useRef } from "react";
import type { IsoDate } from "../../../shared/dates";
import { WORKDAYS_PER_WEEK } from "../../../shared/domain";
import type { PersonMood } from "../../../shared/insights";
import { formatDayLong, formatWeekday } from "../../lib/format";
import { useChartTooltip } from "./ChartTooltip";

/**
 * Diverging colour for a mood score in [-1, 1]: bad ← grey midpoint → good.
 * Mixed in OKLab so equal steps look equally different.
 */
export function moodColor(score: number): string {
  const amount = Math.round(Math.min(Math.abs(score), 1) * 100);
  const pole = score >= 0 ? "var(--good)" : "var(--bad)";
  return `color-mix(in oklab, ${pole} ${amount}%, var(--mood-mid))`;
}

/** People × days heatmap of net mood. */
export function MoodMap({ people, days }: { people: PersonMood[]; days: readonly IsoDate[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { bind, element: tooltip } = useChartTooltip(containerRef);
  const gridStyle: CSSProperties = {
    gridTemplateColumns: `minmax(7rem, 10rem) repeat(${days.length}, minmax(2.25rem, 1fr))`,
  };

  return (
    <figure className="flex flex-col gap-3">
      <div ref={containerRef} className="relative overflow-x-auto">
        <div className="grid min-w-max gap-0.5" style={gridStyle}>
          <div />
          {days.map((d, i) => (
            <div
              key={d}
              className={`pb-1 text-center text-[11px] text-ink-3 ${i > 0 && i % WORKDAYS_PER_WEEK === 0 ? "ml-1.5" : ""}`}
            >
              {formatWeekday(d).slice(0, 2)} {Number(d.slice(8))}
            </div>
          ))}
          {people.map(({ person, days: moods }) => (
            <div key={person.id} className="contents">
              <div className="truncate pr-2 text-sm leading-9">{person.name}</div>
              {moods.map((m, i) => {
                const { good, neutral, bad } = m.counts;
                const label = `${person.name}, ${formatDayLong(m.date)}: ${good} good, ${neutral} neutral, ${bad} bad`;
                const glyph = m.score === null ? "" : m.score > 0 ? "+" : m.score < 0 ? "−" : "•";
                return (
                  <button
                    key={m.date}
                    type="button"
                    aria-label={label}
                    className={`flex h-9 items-center justify-center rounded text-xs font-bold ${i > 0 && i % WORKDAYS_PER_WEEK === 0 ? "ml-1.5" : ""} ${m.score === null ? "border border-dashed border-line" : ""} ${m.score !== null && Math.abs(m.score) >= 0.5 ? "text-white" : "text-ink-2"}`}
                    style={m.score === null ? undefined : { background: moodColor(m.score) }}
                    {...bind(
                      m.score === null ? (
                        <span>
                          <strong>{person.name}</strong> · {formatDayLong(m.date)}
                          <br />
                          Nothing logged
                        </span>
                      ) : (
                        <span>
                          <strong>{person.name}</strong> · {formatDayLong(m.date)}
                          <br />
                          {good} good · {neutral} neutral · {bad} bad
                        </span>
                      ),
                    )}
                  >
                    <span aria-hidden="true">{glyph}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        {tooltip}
      </div>
      <figcaption className="flex flex-wrap items-center gap-3 text-xs text-ink-2">
        <span>Mostly bad</span>
        <span
          className="h-2.5 w-40 rounded-full"
          aria-hidden="true"
          style={{
            background: `linear-gradient(to right, ${moodColor(-1)}, ${moodColor(0)}, ${moodColor(1)})`,
          }}
        />
        <span>Mostly good</span>
        <span
          className="ml-3 inline-block h-3 w-4 rounded border border-dashed border-line"
          aria-hidden="true"
        />
        <span>Nothing logged</span>
      </figcaption>
    </figure>
  );
}
