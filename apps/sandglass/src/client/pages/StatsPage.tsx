/**
 * Stats for a range (route /stats?range=&key=). Concept §5: the same blocks at every zoom level, headline tiles
 * first (credited vs target and balance, lost time, overtime, days on
 * target), then the charts. Numbers come from GET /stats, which adds up
 * the domain's per-day totals on the server.
 */

import "@awesome.me/webawesome/dist/components/number-ticker/number-ticker.js";
import "../styles/stats.css";
import type { ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { StatsDto, StatsRange } from "../../shared/api/stats";
import { STATS_RANGES } from "../../shared/api/stats";
import {
  type DisplayPrefs,
  describeBalance,
  formatDurationHm,
  formatHours,
  msToMinutes,
} from "../../shared/domain";
import { dateLabel, weekdayDateLabel } from "../../shared/stats/ranges";
import { LoadError, PageHeader, Segmented, SkeletonCards } from "../components/ui";
import { BalanceChart } from "../features/stats/BalanceChart";
import { clockText, hoursText, percentText, plural } from "../features/stats/format";
import { HoursChart } from "../features/stats/HoursChart";
import { LostByTag } from "../features/stats/LostByTag";
import { useStats } from "../features/stats/queries";
import { WeekdayChart } from "../features/stats/WeekdayChart";
import { usePageTitle } from "../hooks/usePageTitle";
import { useMeData, useTags } from "../lib/queries";
import { paths } from "../paths";

const RANGE_LABELS: Record<StatsRange, string> = {
  week: "Week",
  period: "Timesheet period",
  month: "Month",
  year: "Year",
  all: "All time",
};

const isRange = (v: string | null): v is StatsRange =>
  v !== null && (STATS_RANGES as readonly string[]).includes(v);

type Prefs = Pick<DisplayPrefs, "hoursFormat" | "decimalPlaces">;

export function StatsPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const rawRange = params.get("range");
  const range: StatsRange = isRange(rawRange) ? rawRange : "week";
  const key = params.get("key") ?? "";
  const { settings } = useMeData();
  const stats = useStats(range, key);
  const tags = useTags();
  const data = stats.data && stats.data.range === range ? stats.data : undefined;
  usePageTitle(data ? `Stats · ${data.label}` : "Stats");
  const prefs = settings.display;

  return (
    <div className="wa-stack wa-gap-l sg-stats-page">
      <PageHeader eyebrow={RANGE_LABELS[range]} title={data?.label ?? "Stats"}>
        {data?.payday ? (
          <p className="wa-body-m">Timesheet due {weekdayDateLabel(data.payday)}</p>
        ) : null}
        <div className="wa-stack wa-gap-s">
          <Segmented<StatsRange>
            label="Range"
            value={range}
            options={STATS_RANGES.map((r) => ({ value: r, label: RANGE_LABELS[r] }))}
            onChange={(r) => {
              if (r) void navigate(paths.stats(r));
            }}
          />
          {range !== "all" ? (
            <div className="wa-cluster wa-gap-xs">
              <wa-button
                size="s"
                appearance="outlined"
                variant="neutral"
                disabled={!data?.prevKey}
                onClick={() => {
                  if (data?.prevKey) void navigate(paths.stats(range, data.prevKey));
                }}
              >
                <wa-icon slot="start" name="chevron-left"></wa-icon>
                Previous
              </wa-button>
              <wa-button
                size="s"
                appearance="outlined"
                variant="neutral"
                disabled={!data?.nextKey}
                onClick={() => {
                  if (data?.nextKey) void navigate(paths.stats(range, data.nextKey));
                }}
              >
                Next
                <wa-icon slot="end" name="chevron-right"></wa-icon>
              </wa-button>
              {data && !data.isCurrent ? (
                <wa-button
                  size="s"
                  appearance="plain"
                  variant="neutral"
                  onClick={() => void navigate(paths.stats(range))}
                >
                  Current
                </wa-button>
              ) : null}
            </div>
          ) : null}
        </div>
      </PageHeader>

      {stats.isPending ? (
        <SkeletonCards count={3} line />
      ) : stats.isError || !data ? (
        <LoadError message="Couldn't load the stats." onRetry={() => void stats.refetch()} />
      ) : (
        <StatsBody
          data={data}
          prefs={prefs}
          clock={settings.display.clockFormat}
          tags={tags.data}
        />
      )}

      <p className="wa-body-s">
        <Link to={paths.tags()}>Manage tags</Link>
      </p>
    </div>
  );
}

function StatsBody({
  data,
  prefs,
  clock,
  tags,
}: {
  data: StatsDto;
  prefs: Prefs;
  clock: "24" | "12";
  tags: Parameters<typeof LostByTag>[0]["tags"];
}) {
  const s = data.summary;
  const nothingYet = s.workingDays === 0 && s.creditedMs === 0;
  return (
    <div className="wa-stack wa-gap-l">
      {s.todayOpen ? (
        <p className="wa-body-s sg-quiet">Today is still running. It counts once you're done.</p>
      ) : null}
      {s.needsReviewDays > 0 ? (
        <wa-callout variant="warning" appearance="filled-outlined" size="s">
          <wa-icon slot="icon" name="circle-info"></wa-icon>
          {plural(s.needsReviewDays, "day")} still {s.needsReviewDays === 1 ? "needs" : "need"}{" "}
          review; {s.needsReviewDays === 1 ? "it is" : "they are"} counted provisionally.
        </wa-callout>
      ) : null}

      <div className="wa-grid wa-gap-m sg-stats-tiles">
        <Tile
          label="Credited"
          minutes={msToMinutes(s.creditedMs)}
          prefs={prefs}
          note={`of ${hoursText(s.targetMs, prefs)} · ${describeBalance(s.balanceMs)}`}
          extra={
            s.rangeTargetMs !== s.targetMs
              ? `${hoursText(s.rangeTargetMs, prefs)} for the whole range`
              : undefined
          }
        />
        <Tile
          label="Lost time"
          minutes={msToMinutes(s.lostMs)}
          prefs={prefs}
          note={s.lostShare === null ? "No target yet" : `${percentText(s.lostShare)} of target`}
        />
        <Tile
          label="Overtime"
          minutes={msToMinutes(s.overtimeMs)}
          prefs={prefs}
          prefix="+"
          note="Time past the target, added up"
        />
        <Tile
          label="Days on target"
          count={s.daysOnTarget}
          note={`of ${plural(s.workingDays, "working day")}`}
        />
      </div>

      {nothingYet && data.buckets.every((b) => b.status !== "open") ? (
        <p className="wa-body-m sg-quiet">
          Nothing counted in this range yet. Days count once they are done.
        </p>
      ) : null}

      <HoursChart data={data} prefs={prefs} />
      <LostByTag rows={data.lostByTag} tags={tags} prefs={prefs} lostMs={s.lostMs} />
      {data.balanceLine.length >= 2 ? <BalanceChart data={data} /> : null}
      {data.range !== "week" && data.byWeekday.length > 0 ? (
        <WeekdayChart rows={data.byWeekday} prefs={prefs} />
      ) : null}

      <div className="wa-grid wa-gap-m sg-stats-pair">
        <MiniCard title="Lunch">
          {data.lunch.eligibleDays === 0 ? (
            <p className="wa-body-s sg-quiet">No lunch days counted yet.</p>
          ) : (
            <dl className="sg-stats-dl wa-body-s">
              <dt>Taken</dt>
              <dd>
                {data.lunch.takenDays} of {plural(data.lunch.eligibleDays, "day")}
              </dd>
              <dt>Average length</dt>
              <dd>
                {data.lunch.avgLengthMs === null ? "–" : formatDurationHm(data.lunch.avgLengthMs)}
              </dd>
              <dt>Overruns</dt>
              <dd>
                {data.lunch.overruns === 0
                  ? "None"
                  : `${plural(data.lunch.overruns, "time")}, ${formatDurationHm(data.lunch.overrunMs)} lost`}
              </dd>
            </dl>
          )}
        </MiniCard>
        <MiniCard title="Start and finish">
          {data.times.days === 0 || data.times.avgStartMin === null ? (
            <p className="wa-body-s sg-quiet">No clock-ins counted yet.</p>
          ) : (
            <dl className="sg-stats-dl wa-body-s">
              <dt>Average start</dt>
              <dd>
                {clockText(data.times.avgStartMin, clock)}
                {data.times.avgExpectedStartMin !== null
                  ? ` (expected ${clockText(data.times.avgExpectedStartMin, clock)})`
                  : ""}
              </dd>
              <dt>Late starts</dt>
              <dd>
                {data.times.lateStarts} of {plural(data.times.days, "day")}
              </dd>
              <dt>Average finish</dt>
              <dd>
                {data.times.avgFinishMin === null ? "–" : clockText(data.times.avgFinishMin, clock)}
              </dd>
            </dl>
          )}
        </MiniCard>
      </div>

      {data.range === "all" ? <Records data={data} prefs={prefs} clock={clock} /> : null}
    </div>
  );
}

function Tile({
  label,
  minutes,
  count,
  prefs,
  prefix,
  note,
  extra,
}: {
  label: string;
  minutes?: number;
  count?: number;
  prefs?: Prefs;
  prefix?: string;
  note: string;
  extra?: string | undefined;
}) {
  const formatter =
    minutes !== undefined && prefs
      ? (v: number) => `${prefix && v > 0 ? prefix : ""}${formatHours(Math.round(v), prefs)}`
      : (v: number) => String(Math.round(v));
  const value = minutes ?? count ?? 0;
  const unit = minutes !== undefined && prefs?.hoursFormat === "decimal" ? " h" : "";
  return (
    <wa-card className="sg-stats-tile">
      <div className="wa-stack wa-gap-2xs">
        <p className="wa-caption-m sg-quiet">{label}</p>
        <p className="sg-stats-figure">
          <wa-number-ticker
            value={value}
            duration={900}
            valueFormatter={formatter}
          ></wa-number-ticker>
          {unit}
        </p>
        <p className="wa-body-s">{note}</p>
        {extra ? <p className="wa-caption-s sg-quiet">{extra}</p> : null}
      </div>
    </wa-card>
  );
}

function MiniCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <wa-card className="sg-stats-card">
      <section className="wa-stack wa-gap-s">
        <h2 className="wa-heading-m">{title}</h2>
        {children}
      </section>
    </wa-card>
  );
}

function Records({ data, prefs, clock }: { data: StatsDto; prefs: Prefs; clock: "24" | "12" }) {
  const r = data.records;
  return (
    <MiniCard title="Records">
      <dl className="sg-stats-dl wa-body-s">
        <dt>Longest day</dt>
        <dd>
          {r.longestDay
            ? `${hoursText(r.longestDay.creditedMs, prefs)} on ${dateLabel(r.longestDay.date)}`
            : "–"}
        </dd>
        <dt>Longest unbroken stretch</dt>
        <dd>
          {r.longestStretch
            ? `${formatDurationHm(r.longestStretch.ms)} on ${dateLabel(r.longestStretch.date)}`
            : "–"}
        </dd>
        <dt>Earliest start</dt>
        <dd>
          {r.earliestStart
            ? `${clockText(r.earliestStart.minutes, clock)} on ${dateLabel(r.earliestStart.date)}`
            : "–"}
        </dd>
        <dt>Total worked</dt>
        <dd>{hoursText(r.totalWorkedMs, prefs)}</dd>
        <dt>Lifetime balance</dt>
        <dd>{describeBalance(r.balanceMs)}</dd>
      </dl>
    </MiniCard>
  );
}
