import type { InsightsDto } from "../../shared/api";
import { EmptyState, LoadError, PageHeader, SkeletonCards } from "../components/ui";
import { feelLine, intentionShares, rhythmColumns } from "../lib/calendar";
import { formatDayMonth, formatShortDate, weekRange } from "../lib/dates";
import { useCoachMemory, useInsights, useMeData } from "../lib/queries";
import { routineOf } from "../lib/today";

const WEEKDAY_INITIALS = ["M", "T", "W", "T", "F", "S", "S"];

function Rhythm({ rhythm }: { rhythm: InsightsDto["rhythm"] }) {
  const columns = rhythmColumns(rhythm);
  const reflected = rhythm.filter((d) => d.reflected).length;
  return (
    <wa-card appearance="outlined" className="tm-insight-card">
      <div className="wa-stack wa-gap-m">
        <div className="wa-stack wa-gap-3xs">
          <h2 className="wa-heading-m">Rhythm</h2>
          <p className="wa-caption-m tm-quiet">Days you reflected, last 12 weeks</p>
        </div>
        <div className="tm-rhythm" aria-hidden="true">
          <div className="tm-rhythm-labels">
            {WEEKDAY_INITIALS.map((d, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed weekday rows
              <span key={i}>{i % 2 === 0 ? d : ""}</span>
            ))}
          </div>
          {columns.map((col, ci) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: columns are weeks in order
            <div key={ci} className="tm-rhythm-col">
              {col.map((cell, ri) =>
                cell ? (
                  <span
                    key={cell.date}
                    className={cell.reflected ? "tm-rhythm-cell tm-rhythm-on" : "tm-rhythm-cell"}
                    title={`${formatShortDate(cell.date)}: ${cell.reflected ? "reflected" : "no entry"}`}
                  />
                ) : (
                  // biome-ignore lint/suspicious/noArrayIndexKey: empty slot
                  <span key={ri} className="tm-rhythm-cell tm-rhythm-blank" />
                ),
              )}
            </div>
          ))}
        </div>
        <p className="wa-visually-hidden">
          You reflected on {reflected} of the last {rhythm.length} days.
        </p>
        <details className="tm-data-table">
          <summary className="wa-caption-m">Show as a table</summary>
          <table>
            <thead>
              <tr>
                <th scope="col">Week of</th>
                <th scope="col">Days reflected</th>
              </tr>
            </thead>
            <tbody>
              {columns.map((col) => {
                const first = col.find((c) => c !== null);
                return first ? (
                  <tr key={first.date}>
                    <td>{formatDayMonth(first.date)}</td>
                    <td>{col.filter((c) => c?.reflected).length}</td>
                  </tr>
                ) : null;
              })}
            </tbody>
          </table>
        </details>
      </div>
    </wa-card>
  );
}

const BOX = { width: 320, height: 140, padX: 12, padY: 14 };

function HowDaysFelt({ weeks }: { weeks: InsightsDto["feelByWeek"] }) {
  const values = weeks.map((w) => w.average);
  const segments = feelLine(values, BOX);
  const hasData = values.some((v) => v !== null);
  return (
    <wa-card appearance="outlined" className="tm-insight-card">
      <div className="wa-stack wa-gap-m">
        <div className="wa-stack wa-gap-3xs">
          <h2 className="wa-heading-m">How days felt</h2>
          <p className="wa-caption-m tm-quiet">Weekly average stone, last 12 weeks</p>
        </div>
        {hasData ? (
          <div className="tm-feel-chart">
            <div className="tm-feel-axis wa-caption-s" aria-hidden="true">
              <span>Good</span>
              <span>Rough</span>
            </div>
            <svg
              viewBox={`0 0 ${BOX.width} ${BOX.height}`}
              className="tm-feel-svg"
              role="img"
              aria-label="Weekly average of how days felt, from Rough to Good. A table follows."
            >
              <line
                x1={BOX.padX}
                x2={BOX.width - BOX.padX}
                y1={BOX.padY}
                y2={BOX.padY}
                className="tm-grid-line"
              />
              <line
                x1={BOX.padX}
                x2={BOX.width - BOX.padX}
                y1={BOX.height - BOX.padY}
                y2={BOX.height - BOX.padY}
                className="tm-grid-line"
              />
              {segments.map((seg) =>
                seg.length > 1 ? (
                  <polyline
                    key={`l${seg[0]?.index}`}
                    points={seg.map((p) => `${p.x},${p.y}`).join(" ")}
                    className="tm-feel-line"
                  />
                ) : null,
              )}
              {segments.flat().map((p) => (
                <g key={p.index}>
                  <circle cx={p.x} cy={p.y} r={10} className="tm-hit" />
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={6}
                    className="tm-feel-point"
                    style={{ fill: `var(--tm-mood-${Math.round(p.value)})` }}
                  />
                  <title>
                    Week of {formatDayMonth(weekRange(weeks[p.index]?.weekKey ?? "2026-W01").from)}:{" "}
                    {p.value.toFixed(1)} of 5
                  </title>
                </g>
              ))}
            </svg>
          </div>
        ) : (
          <p className="tm-quiet">No stones yet. They come from the evening's last question.</p>
        )}
        <details className="tm-data-table">
          <summary className="wa-caption-m">Show as a table</summary>
          <table>
            <thead>
              <tr>
                <th scope="col">Week of</th>
                <th scope="col">Average (1 Rough – 5 Good)</th>
              </tr>
            </thead>
            <tbody>
              {weeks.map((w) => (
                <tr key={w.weekKey}>
                  <td>{formatDayMonth(weekRange(w.weekKey).from)}</td>
                  <td>{w.average === null ? "No stones" : w.average.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>
    </wa-card>
  );
}

function Intentions({ counts }: { counts: InsightsDto["intentions"] }) {
  const shares = intentionShares(counts);
  const parts = [
    { key: "held", label: "Held to it", count: counts.held, share: shares.held },
    { key: "partly", label: "Partly", count: counts.partly, share: shares.partly },
    { key: "not", label: "Not today", count: counts.not, share: shares.not },
  ] as const;
  return (
    <wa-card appearance="outlined" className="tm-insight-card">
      <div className="wa-stack wa-gap-m">
        <div className="wa-stack wa-gap-3xs">
          <h2 className="wa-heading-m">Intentions</h2>
          <p className="wa-caption-m tm-quiet">How the evening check went, last 4 weeks</p>
        </div>
        {shares.total === 0 ? (
          <p className="tm-quiet">No intention checks yet.</p>
        ) : (
          <>
            <div className="tm-bar" aria-hidden="true">
              {parts.map((p) =>
                p.count > 0 ? (
                  <span
                    key={p.key}
                    className={`tm-bar-seg tm-bar-${p.key}`}
                    style={{ flexGrow: p.share }}
                    title={`${p.label}: ${p.count}`}
                  />
                ) : null,
              )}
            </div>
            <ul className="tm-legend wa-cluster wa-gap-l wa-list-plain">
              {parts.map((p) => (
                <li key={p.key} className="wa-cluster wa-gap-xs">
                  <span className={`tm-legend-swatch tm-bar-${p.key}`} aria-hidden="true" />
                  <span>
                    {p.label} <span className="tm-quiet">{p.count}</span>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </wa-card>
  );
}

function Themes() {
  const { coach } = useMeData();
  const memory = useCoachMemory(coach.configured && coach.enabled);
  if (!coach.configured || !coach.enabled) return null;
  const themes = (memory.data?.themes ?? [])
    .slice()
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);
  if (themes.length === 0) return null;
  return (
    <wa-card appearance="filled-outlined" className="tm-coach">
      <div slot="header" className="tm-coach-label">
        <wa-icon name="feather"></wa-icon>
        <span>Coach · AI</span>
      </div>
      <div className="wa-stack wa-gap-s wa-body-s">
        <h2 className="wa-caption-m tm-coach-heading">Recurring themes</h2>
        <ul className="tm-coach-list">
          {themes.map((t) => (
            <li key={t.key}>
              {t.label} <span className="tm-coach-quiet">· seen {t.count} times</span>
            </li>
          ))}
        </ul>
      </div>
    </wa-card>
  );
}

/**
 * Stones and intention checks come from the evening. When the evening is
 * optional and those cards have nothing to show, they are left out rather
 * than reporting an absence.
 */
function InsightCards({ insights }: { insights: InsightsDto }) {
  const { settings } = useMeData();
  const evening = routineOf(settings).evening;
  const showFeel = evening || insights.feelByWeek.some((w) => w.average !== null);
  const showIntentions = evening || intentionShares(insights.intentions).total > 0;
  return (
    <div className="wa-stack wa-gap-l">
      {showFeel ? (
        <div className="tm-insight-grid">
          <Rhythm rhythm={insights.rhythm} />
          <HowDaysFelt weeks={insights.feelByWeek} />
        </div>
      ) : (
        <Rhythm rhythm={insights.rhythm} />
      )}
      {showIntentions ? <Intentions counts={insights.intentions} /> : null}
      <Themes />
    </div>
  );
}

export function InsightsPage() {
  const insights = useInsights();
  return (
    <div className="wa-stack wa-gap-xl">
      <PageHeader title="Insights" />
      {insights.isPending ? (
        <SkeletonCards count={3} />
      ) : insights.isError ? (
        <LoadError
          message="Couldn't load insights. Try again."
          onRetry={() => void insights.refetch()}
        />
      ) : insights.data.totalEntries < 5 ? (
        <EmptyState icon="water">A few more entries and patterns will start to show.</EmptyState>
      ) : (
        <InsightCards insights={insights.data} />
      )}
    </div>
  );
}
