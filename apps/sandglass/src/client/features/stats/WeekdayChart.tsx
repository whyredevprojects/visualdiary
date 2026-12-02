/**
 * "By weekday": average credited, lost and overtime per weekday. Ember for
 * credited up to the target, blue flame for overtime past it, hatched grey
 * for lost time (theming.md §3.6). No tag colours here.
 */

import { WEEKDAY_NAMES } from "@workspace/dates";
import type { WeekdayStatDto } from "../../../shared/api/stats";
import type { DisplayPrefs } from "../../../shared/domain";
import { pct } from "../../../shared/stats/chart";
import { ChartCard, LegendItem } from "./ChartFrame";
import { cssVars, hoursText, plural, plusHm } from "./format";

type Prefs = Pick<DisplayPrefs, "hoursFormat" | "decimalPlaces">;

const dayName = (wd: number) => WEEKDAY_NAMES[wd - 1] ?? "";

export function WeekdayChart({ rows, prefs }: { rows: readonly WeekdayStatDto[]; prefs: Prefs }) {
  const max = Math.max(
    0,
    ...rows.map((r) => Math.max(r.avgCreditedMs, r.avgTargetMs) + r.avgLostMs),
  );
  return (
    <ChartCard
      id="sg-stats-weekday"
      title="By weekday"
      subtitle="Averages per day. Do the long days cover the short one?"
      legend={
        <div className="wa-cluster wa-gap-m wa-body-s sg-stats-legend">
          <LegendItem kind="work">Credited</LegendItem>
          <LegendItem kind="over">Overtime</LegendItem>
          <LegendItem kind="lost">Lost</LegendItem>
          <LegendItem kind="tick">Target</LegendItem>
        </div>
      }
    >
      <ul className="sg-stats-plain wa-stack wa-gap-s">
        {rows.map((r) => {
          const base = Math.min(r.avgCreditedMs, r.avgTargetMs || r.avgCreditedMs);
          const over = r.avgCreditedMs - base;
          const details = [
            `${hoursText(r.avgCreditedMs, prefs)} of ${hoursText(r.avgTargetMs, prefs)}`,
          ];
          if (r.avgOvertimeMs > 0) details.push(`${plusHm(r.avgOvertimeMs)} over`);
          if (r.avgLostMs > 0) details.push(`${hoursText(r.avgLostMs, prefs)} lost`);
          return (
            <li key={r.weekday} className="wa-stack wa-gap-3xs">
              <div className="wa-split wa-gap-s wa-body-s">
                <span>
                  {dayName(r.weekday)} <span className="sg-quiet">({plural(r.days, "day")})</span>
                </span>
                <span>{details.join(" · ")}</span>
              </div>
              <span className="sg-stats-hbar" aria-hidden="true">
                <span
                  className="sg-stats-hseg sg-stats-hseg-work"
                  style={cssVars({ "--sg-stats-w": pct(base, max) })}
                ></span>
                {over > 0 ? (
                  <span
                    className="sg-stats-hseg sg-stats-hseg-over"
                    style={cssVars({ "--sg-stats-w": pct(over, max) })}
                  ></span>
                ) : null}
                {r.avgLostMs > 0 ? (
                  <span
                    className="sg-stats-hseg sg-stats-hseg-lost"
                    style={cssVars({ "--sg-stats-w": pct(r.avgLostMs, max) })}
                  ></span>
                ) : null}
                {r.avgTargetMs > 0 ? (
                  <span
                    className="sg-stats-htick"
                    style={cssVars({ "--sg-stats-x": pct(r.avgTargetMs, max) })}
                  ></span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </ChartCard>
  );
}
