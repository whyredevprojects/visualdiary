/**
 * "Lost time by tag": ranked horizontal bars, each labelled directly with
 * the tag's icon and name and its hours, count and average length (no
 * legend to match). Tag colours only; no overtime here (theming.md §3.6).
 * Shortfall a tag explains ("Left early: appointment") is listed with it
 * but kept apart from lost time.
 */

import type { TagDto } from "../../../shared/api";
import type { TagStatDto } from "../../../shared/api/stats";
import { type DisplayPrefs, formatDurationHm } from "../../../shared/domain";
import { pct } from "../../../shared/stats/chart";
import { ChartCard } from "./ChartFrame";
import { cssVars, hoursText, plural, tagView } from "./format";

type Prefs = Pick<DisplayPrefs, "hoursFormat" | "decimalPlaces">;

export function LostByTag({
  rows,
  tags,
  prefs,
  lostMs,
}: {
  rows: readonly TagStatDto[];
  tags: readonly TagDto[] | undefined;
  prefs: Prefs;
  lostMs: number;
}) {
  const lostRows = rows.filter((r) => r.lostMs > 0);
  const shortRows = rows.filter((r) => r.shortfallMs > 0);
  const max = Math.max(0, ...lostRows.map((r) => r.lostMs));
  return (
    <ChartCard
      id="sg-stats-lost"
      title="Lost time by tag"
      subtitle={
        lostMs > 0
          ? `${hoursText(lostMs, prefs)} away beyond any allowance.`
          : "Time away beyond any allowance."
      }
    >
      {lostRows.length === 0 ? (
        <p className="wa-body-m sg-quiet">No time lost in this range.</p>
      ) : (
        <ol className="sg-stats-tags wa-stack wa-gap-s">
          {lostRows.map((r) => {
            const t = tagView(r.tagId, tags);
            return (
              <li key={r.tagId} className="wa-stack wa-gap-3xs">
                <div className="wa-split wa-gap-s wa-body-s">
                  <span className="wa-cluster wa-gap-2xs sg-stats-tagname">
                    <wa-icon
                      name={t.icon}
                      style={cssVars({ "--sg-stats-color": t.color })}
                    ></wa-icon>
                    <span>{t.name}</span>
                  </span>
                  <span className="sg-stats-tagvalue">
                    <strong>{hoursText(r.lostMs, prefs)}</strong>
                    <span className="sg-quiet">
                      {" "}
                      · {plural(r.count, "time")} · avg {formatDurationHm(r.avgMs)}
                    </span>
                  </span>
                </div>
                <span className="sg-stats-track" aria-hidden="true">
                  <span
                    className={
                      t.untagged ? "sg-stats-tagbar sg-stats-tagbar-untagged" : "sg-stats-tagbar"
                    }
                    style={cssVars({
                      "--sg-stats-w": pct(r.lostMs, max),
                      "--sg-stats-color": t.color,
                    })}
                  ></span>
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {shortRows.length > 0 ? (
        <div className="wa-stack wa-gap-2xs">
          <h3 className="wa-heading-s">Left early</h3>
          <ul className="sg-stats-plain wa-stack wa-gap-3xs wa-body-s">
            {shortRows.map((r) => {
              const t = tagView(r.tagId, tags);
              return (
                <li key={r.tagId} className="wa-cluster wa-gap-2xs">
                  <wa-icon name={t.icon} style={cssVars({ "--sg-stats-color": t.color })}></wa-icon>
                  <span>
                    {t.name}: {hoursText(r.shortfallMs, prefs)} short on{" "}
                    {plural(r.shortfallDays, "day")}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </ChartCard>
  );
}
