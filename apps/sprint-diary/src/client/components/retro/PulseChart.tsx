import { useRef, useState } from "react";
import { WORKDAYS_PER_WEEK } from "../../../shared/domain";
import type { DayMood } from "../../../shared/insights";
import { formatDayLong, formatWeekday } from "../../lib/format";
import { SentimentGlyph } from "../Sentiment";
import { useChartTooltip } from "./ChartTooltip";

const HALF_HEIGHT = 96;

/**
 * Diverging bar chart of the team's day-by-day mood: good entries rise
 * above the baseline, bad ones hang below it. Neutral entries carry no
 * polarity, so they appear in the tooltip and table rather than as bars.
 */
export function PulseChart({ days }: { days: DayMood[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { bind, element: tooltip } = useChartTooltip(containerRef);
  const [asTable, setAsTable] = useState(false);
  const max = Math.max(1, ...days.flatMap((d) => [d.counts.good, d.counts.bad]));

  return (
    <figure className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ul className="flex items-center gap-4 text-xs text-ink-2" aria-label="Legend">
          <li className="flex items-center gap-1.5">
            <SentimentGlyph sentiment="good" size="sm" /> Good (above the line)
          </li>
          <li className="flex items-center gap-1.5">
            <SentimentGlyph sentiment="bad" size="sm" /> Bad (below the line)
          </li>
        </ul>
        <button
          type="button"
          onClick={() => setAsTable((v) => !v)}
          className="text-xs text-ink-2 underline"
        >
          {asTable ? "Show chart" : "Show as table"}
        </button>
      </div>

      {asTable ? (
        <PulseTable days={days} />
      ) : (
        <div ref={containerRef} className="relative overflow-x-auto">
          <div className="flex min-w-max">
            {/* Y axis: entry counts, symmetric about the baseline. */}
            <div
              className="flex w-6 shrink-0 flex-col justify-between pr-1 text-right text-[10px] text-ink-3 tabular-nums"
              style={{ height: HALF_HEIGHT * 2 }}
              aria-hidden="true"
            >
              <span>{max}</span>
              <span>0</span>
              <span>{max}</span>
            </div>
            {days.map((day, i) => {
              const goodH = (day.counts.good / max) * HALF_HEIGHT;
              const badH = (day.counts.bad / max) * HALF_HEIGHT;
              const label = `${formatDayLong(day.date)}: ${day.counts.good} good, ${day.counts.neutral} neutral, ${day.counts.bad} bad`;
              return (
                <div
                  key={day.date}
                  className={`flex min-w-12 flex-1 flex-col items-center ${i > 0 && i % WORKDAYS_PER_WEEK === 0 ? "border-l-2 border-line-strong" : ""}`}
                >
                  <button
                    type="button"
                    aria-label={label}
                    className="group relative flex w-full flex-col items-center"
                    style={{ height: HALF_HEIGHT * 2 }}
                    {...bind(
                      <div className="flex flex-col gap-1">
                        <strong className="font-semibold">{formatDayLong(day.date)}</strong>
                        <span className="flex items-center gap-1.5">
                          <SentimentGlyph sentiment="good" size="sm" /> {day.counts.good} good
                        </span>
                        <span className="flex items-center gap-1.5">
                          <SentimentGlyph sentiment="neutral" size="sm" /> {day.counts.neutral}{" "}
                          neutral
                        </span>
                        <span className="flex items-center gap-1.5">
                          <SentimentGlyph sentiment="bad" size="sm" /> {day.counts.bad} bad
                        </span>
                      </div>,
                    )}
                  >
                    {/* Gridlines are recessive; the baseline is the only firm line. */}
                    <span
                      className="absolute inset-x-0 top-0 border-t border-dashed border-line"
                      aria-hidden="true"
                    />
                    <span
                      className="absolute inset-x-0 bottom-0 border-b border-dashed border-line"
                      aria-hidden="true"
                    />
                    <span
                      className="absolute inset-x-0 top-1/2 border-t border-line-strong"
                      aria-hidden="true"
                    />
                    <span
                      className="absolute inset-0 rounded-md group-hover:bg-surface-2/60"
                      aria-hidden="true"
                    />
                    <span
                      className="relative flex h-1/2 w-full items-end justify-center"
                      aria-hidden="true"
                    >
                      <span
                        className="w-5 max-w-[60%] rounded-t bg-good"
                        style={{ height: goodH }}
                      />
                    </span>
                    <span
                      className="relative flex h-1/2 w-full items-start justify-center"
                      aria-hidden="true"
                    >
                      <span className="w-5 max-w-[60%] rounded-b bg-bad" style={{ height: badH }} />
                    </span>
                  </button>
                  <span className="mt-1.5 text-[11px] text-ink-3">
                    {formatWeekday(day.date)} {Number(day.date.slice(8))}
                  </span>
                </div>
              );
            })}
          </div>
          {tooltip}
        </div>
      )}
    </figure>
  );
}

function PulseTable({ days }: { days: DayMood[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-ink-3">
          <tr>
            <th className="py-1 pr-4 font-medium">Day</th>
            <th className="py-1 pr-4 text-right font-medium">Good</th>
            <th className="py-1 pr-4 text-right font-medium">Neutral</th>
            <th className="py-1 text-right font-medium">Bad</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {days.map((d) => (
            <tr key={d.date} className="border-t border-line">
              <td className="py-1 pr-4">{formatDayLong(d.date)}</td>
              <td className="py-1 pr-4 text-right">{d.counts.good}</td>
              <td className="py-1 pr-4 text-right">{d.counts.neutral}</td>
              <td className="py-1 text-right">{d.counts.bad}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
