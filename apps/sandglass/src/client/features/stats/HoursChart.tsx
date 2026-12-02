/**
 * "Hours per day" (or per week for Year and All time): a column per bucket
 * with a target tick. Credited time is ember (PTO credit quiet, the lunch
 * allowance hatched spark), anything above the tick is overtime in blue
 * flame, and a shortfall is an outlined empty gap up to the tick
 * (theming.md §3.6). No tag colours here.
 */

import type { StatsBucketDto, StatsDto } from "../../../shared/api/stats";
import type { DisplayPrefs } from "../../../shared/domain";
import { barParts, labelEvery, niceScale, pct } from "../../../shared/stats/chart";
import { dateLabel, spanLabel, weekdayDateLabel } from "../../../shared/stats/ranges";
import { ChartCard, LegendItem, useActiveIndex } from "./ChartFrame";
import { cssVars, hoursText, plusHm } from "./format";

type Prefs = Pick<DisplayPrefs, "hoursFormat" | "decimalPlaces">;

const OVERRIDE_NAMES = { holiday: "Holiday", pto: "PTO", sick: "Sick", custom: "Custom target" };

function bucketName(b: StatsBucketDto, byWeek: boolean): string {
  return byWeek ? `Week of ${spanLabel(b.from, b.to)}` : weekdayDateLabel(b.key);
}

function describeBucket(b: StatsBucketDto, byWeek: boolean, prefs: Prefs): string {
  const name = bucketName(b, byWeek);
  if (b.status === "untracked") return `${name}: before tracking started`;
  if (b.status === "future") return `${name}: target ${hoursText(b.targetMs, prefs)}`;
  const parts = [`${hoursText(b.creditedMs, prefs)} of ${hoursText(b.targetMs, prefs)}`];
  if (b.overtimeMs > 0) parts.push(`${plusHm(b.overtimeMs)} over`);
  else if (b.status === "counted" && b.balanceMs < 0)
    parts.push(`${hoursText(-b.balanceMs, prefs)} short`);
  if (b.override) parts.push(OVERRIDE_NAMES[b.override]);
  if (b.lostMs > 0) parts.push(`${hoursText(b.lostMs, prefs)} lost`);
  if (b.status === "open") parts.push(byWeek ? "still running" : "today, still running");
  if (b.needsReview) parts.push("needs review");
  return `${name}: ${parts.join(" · ")}`;
}

/** Short x label: weekday initial + day for a week, the day for a month, "Dec 7" for weeks. */
function xLabel(b: StatsBucketDto, data: StatsDto): string {
  if (data.granularity === "week") return dateLabel(b.key).split(" ").slice(0, 2).join(" ");
  if (data.range === "week") return weekdayDateLabel(b.key).split(" ")[0] ?? "";
  return String(Number(b.key.slice(8)));
}

export function HoursChart({ data, prefs }: { data: StatsDto; prefs: Prefs }) {
  const byWeek = data.granularity === "week";
  const buckets = data.buckets;
  const active = useActiveIndex(buckets.length);
  const top = Math.max(0, ...buckets.map((b) => Math.max(b.creditedMs, b.targetMs)));
  const scale = niceScale(top);
  const every = labelEvery(buckets.length, data.range === "week" ? 7 : 10);
  const current = active.index !== null ? buckets[active.index] : undefined;
  const hasAllowance = buckets.some((b) => b.allowanceMs > 0);
  const hasOverride = buckets.some((b) => b.overrideCreditMs > 0);
  const title = byWeek ? "Hours per week" : "Hours per day";

  return (
    <ChartCard
      id="sg-stats-hours"
      title={title}
      subtitle="Bars are credited time; the tick is the target."
      legend={
        <div className="wa-cluster wa-gap-m wa-body-s sg-stats-legend">
          <LegendItem kind="work">Worked</LegendItem>
          {hasAllowance ? <LegendItem kind="allowance">Lunch allowance</LegendItem> : null}
          {hasOverride ? <LegendItem kind="override">PTO or sick</LegendItem> : null}
          <LegendItem kind="over">Overtime</LegendItem>
          <LegendItem kind="tick">Target</LegendItem>
        </div>
      }
      readout={
        current
          ? describeBucket(current, byWeek, prefs)
          : "Point at a bar, or focus the chart and use the arrow keys."
      }
      table={
        <table className="sg-stats-table wa-body-s">
          <thead>
            <tr>
              <th scope="col">{byWeek ? "Week" : "Day"}</th>
              <th scope="col">Credited</th>
              <th scope="col">Target</th>
              <th scope="col">Balance</th>
            </tr>
          </thead>
          <tbody>
            {buckets
              .filter((b) => b.status !== "untracked")
              .map((b) => (
                <tr key={b.key}>
                  <th scope="row">{bucketName(b, byWeek)}</th>
                  <td>{b.status === "future" ? "" : hoursText(b.creditedMs, prefs)}</td>
                  <td>{hoursText(b.targetMs, prefs)}</td>
                  <td>
                    {b.status === "counted"
                      ? b.balanceMs >= 0
                        ? plusHm(b.balanceMs)
                        : `−${hoursText(-b.balanceMs, prefs)}`
                      : b.status === "open"
                        ? "running"
                        : ""}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      }
    >
      <div className="sg-stats-plot-wrap">
        <div className="sg-stats-yaxis wa-caption-s" aria-hidden="true">
          {scale.ticks.map((t) => (
            <span
              key={t}
              className="sg-stats-ytick"
              style={cssVars({ "--sg-stats-y": pct(t, scale.maxMs) })}
            >
              {Math.round(t / 3_600_000)}
            </span>
          ))}
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: a focusable chart region read with the arrow keys, not a form group */}
        <div
          className="sg-stats-plot"
          role="group"
          aria-label={`${title} for ${data.label}. Use the arrow keys to read each bar.`}
          {...active.plotProps}
        >
          {scale.ticks.map((t) => (
            <span
              key={t}
              className="sg-stats-grid"
              style={cssVars({ "--sg-stats-y": pct(t, scale.maxMs) })}
              aria-hidden="true"
            ></span>
          ))}
          <div className="sg-stats-cols" style={cssVars({ "--sg-stats-n": buckets.length })}>
            {buckets.map((b, i) => (
              <Column
                key={b.key}
                bucket={b}
                maxMs={scale.maxMs}
                active={active.index === i}
                onPoint={() => active.set(i)}
              />
            ))}
          </div>
        </div>
        <div
          className="sg-stats-xaxis wa-caption-s"
          style={cssVars({ "--sg-stats-n": buckets.length })}
          aria-hidden="true"
        >
          {buckets.map((b, i) => (
            <span key={b.key} className={b.key === data.today ? "sg-stats-xtoday" : undefined}>
              {i % every === 0 ? xLabel(b, data) : ""}
            </span>
          ))}
        </div>
      </div>
    </ChartCard>
  );
}

function Column({
  bucket: b,
  maxMs,
  active,
  onPoint,
}: {
  bucket: StatsBucketDto;
  maxMs: number;
  active: boolean;
  onPoint: () => void;
}) {
  const parts = b.status === "future" || b.status === "untracked" ? [] : barParts(b);
  const showGap = b.status === "counted" && b.creditedMs < b.targetMs;
  return (
    <div
      className="sg-stats-col"
      data-status={b.status}
      data-active={active ? "" : undefined}
      onPointerEnter={onPoint}
      onPointerDown={onPoint}
    >
      {showGap ? (
        <span
          className="sg-stats-gap"
          style={cssVars({
            "--sg-stats-from": pct(b.creditedMs, maxMs),
            "--sg-stats-to": pct(b.targetMs, maxMs),
          })}
        ></span>
      ) : null}
      {parts.map((p, i) => (
        <span
          key={p.kind}
          className={`sg-stats-part sg-stats-part-${p.kind}${i === parts.length - 1 ? " sg-stats-part-top" : ""}`}
          style={cssVars({
            "--sg-stats-from": pct(p.fromMs, maxMs),
            "--sg-stats-to": pct(p.toMs, maxMs),
          })}
        ></span>
      ))}
      {b.targetMs > 0 && b.status !== "untracked" ? (
        <span
          className="sg-stats-tick"
          style={cssVars({ "--sg-stats-y": pct(b.targetMs, maxMs) })}
        ></span>
      ) : null}
    </div>
  );
}
