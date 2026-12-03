/**
 * History (route /history?month=YYYY-MM).
 *
 * Purpose: find and fix any past day (concept §3). A month calendar where
 * each day shows credited hours and a small bar against target, with
 * pay-period boundaries marked; below it the month's days newest first,
 * each with a mini timeline; filters by tag or "needs review" / "edited";
 * jump to a date.
 */

import type WaSelect from "@awesome.me/webawesome/dist/components/select/select.js";
import {
  addDays,
  datesBetween,
  isValidDate,
  isValidMonthKey,
  monthKeyOf,
  monthLabel,
  monthRange,
  shiftMonth,
  weekStartOf,
} from "@workspace/dates";
import { type CSSProperties, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { TagDto, WorkDayDto } from "../../shared/api";
import {
  type DayTotals,
  type DisplayPrefs,
  exportCell,
  formatHours,
  type Instant,
  msToMinutes,
  OVERRIDE_LABELS,
  payPeriodsBetween,
  workDateOf,
} from "../../shared/domain";
import { dayOfMonth, shortDate } from "../../shared/export/labels";
import { EmptyState, LoadError, PageHeader, Segmented, SkeletonCards } from "../components/ui";
import { DayTimeline } from "../features/timesheet/DayTimeline";
import { useClock } from "../hooks/useClock";
import { usePageTitle } from "../hooks/usePageTitle";
import { liveTotals } from "../lib/live";
import { useDays, useMeData, useTags } from "../lib/queries";
import { paths } from "../paths";
import "../styles/timesheet.css";

type Filter = "all" | "review" | "edited";
const ALL_TAGS = "all";

interface Entry {
  dto: WorkDayDto;
  totals: DayTotals;
}

const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export function HistoryPage() {
  const { settings } = useMeData();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const now = useClock(60_000);
  const today = workDateOf(now, settings.timeZone, settings.rolloverHour);
  const asked = params.get("month") ?? "";
  const month = isValidMonthKey(asked) ? asked : monthKeyOf(today);
  usePageTitle(`History ${monthLabel(month)}`);

  const { from, to } = monthRange(month);
  const gridFrom = weekStartOf(from, settings.weekStartsOn);
  const gridTo = addDays(weekStartOf(to, settings.weekStartsOn), 6);
  const days = useDays(gridFrom, gridTo);
  const tags = useTags();

  const [filter, setFilter] = useState<Filter>("all");
  const [tag, setTag] = useState<string>(ALL_TAGS);

  const entries = useMemo(() => {
    const out = new Map<string, Entry>();
    for (const dto of days.data ?? []) {
      out.set(dto.date, { dto, totals: liveTotals(dto, settings, now) });
    }
    return out;
  }, [days.data, settings, now]);

  const periodStarts = new Set(
    payPeriodsBetween(gridFrom, gridTo, settings.payPeriod).map((p) => p.start),
  );
  const paydays = new Set(
    payPeriodsBetween(addDays(gridFrom, -31), gridTo, settings.payPeriod).map((p) => p.payday),
  );

  const go = (m: string) => void navigate(paths.history(m));

  return (
    <div className="wa-stack wa-gap-l sg-timesheet-history">
      <PageHeader title="History">
        <div className="wa-cluster wa-gap-xs">
          <wa-button
            size="s"
            appearance="outlined"
            variant="neutral"
            onClick={() => go(shiftMonth(month, -1))}
          >
            <wa-icon slot="start" name="chevron-left"></wa-icon>
            <span className="wa-visually-hidden">Previous month</span>
          </wa-button>
          <h2 className="wa-heading-m sg-timesheet-month" aria-live="polite">
            {monthLabel(month)}
          </h2>
          <wa-button
            size="s"
            appearance="outlined"
            variant="neutral"
            disabled={month >= monthKeyOf(today)}
            onClick={() => go(shiftMonth(month, 1))}
          >
            <wa-icon slot="start" name="chevron-right"></wa-icon>
            <span className="wa-visually-hidden">Next month</span>
          </wa-button>
          <wa-input
            type="date"
            size="s"
            label="Jump to date"
            className="sg-hide-label sg-timesheet-picker"
            max={today}
            onChange={(e) => {
              const v = (e.target as HTMLInputElement).value;
              if (isValidDate(v)) void navigate(paths.day(v));
            }}
          ></wa-input>
        </div>
      </PageHeader>

      {days.isPending ? (
        <SkeletonCards count={2} />
      ) : days.isError ? (
        <LoadError message="Couldn't load this month." onRetry={() => void days.refetch()} />
      ) : (
        <>
          <Calendar
            dates={datesBetween(gridFrom, gridTo)}
            month={month}
            today={today}
            entries={entries}
            periodStarts={periodStarts}
            paydays={paydays}
            display={settings.display}
            weekStartsOn={settings.weekStartsOn}
          />
          <section className="wa-stack wa-gap-m" aria-labelledby="sg-history-days">
            <div className="wa-split wa-gap-s wa-align-items-end">
              <h2 id="sg-history-days" className="wa-heading-m">
                Days
              </h2>
              <div className="wa-cluster wa-gap-s">
                <Segmented<Filter>
                  label="Show"
                  size="s"
                  value={filter}
                  options={[
                    { value: "all", label: "All" },
                    { value: "review", label: "Needs review" },
                    { value: "edited", label: "Edited" },
                  ]}
                  onChange={(v) => setFilter(v ?? "all")}
                />
                <wa-select
                  size="s"
                  label="Tag"
                  className="sg-hide-label sg-timesheet-tag-filter"
                  value={tag}
                  onChange={(e) => {
                    const next = (e.target as WaSelect).value;
                    if (typeof next === "string" && next) setTag(next);
                  }}
                >
                  <wa-option value={ALL_TAGS}>Any tag</wa-option>
                  {(tags.data ?? []).map((t) => (
                    <wa-option key={t.id} value={t.id}>
                      {t.name}
                    </wa-option>
                  ))}
                </wa-select>
              </div>
            </div>
            <DayList
              entries={[...entries.values()]
                .filter((e) => e.dto.date >= from && e.dto.date <= to && e.dto.date <= today)
                .filter((e) => e.dto.exists || e.dto.override !== null || e.totals.targetMs > 0)
                .filter((e) =>
                  filter === "review"
                    ? e.totals.needsReview
                    : filter === "edited"
                      ? e.dto.edited || e.dto.manual
                      : true,
                )
                .filter((e) => tag === ALL_TAGS || e.dto.absences.some((a) => a.tagId === tag))
                .sort((a, b) => (a.dto.date < b.dto.date ? 1 : -1))}
              tags={tags.data ?? []}
              display={settings.display}
              now={now}
              filtered={filter !== "all" || tag !== ALL_TAGS}
            />
          </section>
        </>
      )}
    </div>
  );
}

type BarState = "none" | "short" | "full" | "over";

function barOf(t: DayTotals): { state: BarState; fill: number } {
  if (t.targetMs === 0)
    return { state: t.creditedMs > 0 ? "over" : "none", fill: t.creditedMs > 0 ? 1 : 0 };
  const fill = Math.min(1, t.creditedMs / t.targetMs);
  if (t.overtimeMs > 0) return { state: "over", fill: 1 };
  return { state: t.remainingMs === 0 ? "full" : "short", fill };
}

function Calendar({
  dates,
  month,
  today,
  entries,
  periodStarts,
  paydays,
  display,
  weekStartsOn,
}: {
  dates: string[];
  month: string;
  today: string;
  entries: ReadonlyMap<string, Entry>;
  periodStarts: ReadonlySet<string>;
  paydays: ReadonlySet<string>;
  display: DisplayPrefs;
  weekStartsOn: 1 | 7;
}) {
  const heads =
    weekStartsOn === 7 ? [WEEKDAY_SHORT[6], ...WEEKDAY_SHORT.slice(0, 6)] : [...WEEKDAY_SHORT];
  return (
    <section aria-label="Calendar" className="wa-stack wa-gap-xs">
      <ol className="sg-timesheet-calendar wa-list-plain" aria-hidden="true">
        {heads.map((h) => (
          <li key={h} className="sg-timesheet-cal-head wa-caption-s sg-quiet">
            {h}
          </li>
        ))}
      </ol>
      <ol className="sg-timesheet-calendar wa-list-plain">
        {dates.map((date) => {
          const entry = entries.get(date);
          const t = entry?.totals;
          const inMonth = date.slice(0, 7) === month;
          const future = date > today;
          const bar = t && !future ? barOf(t) : { state: "none" as const, fill: 0 };
          const classes = ["sg-timesheet-cal-day"];
          if (!inMonth) classes.push("sg-timesheet-cal-outside");
          if (date === today) classes.push("sg-timesheet-cal-today");
          if (periodStarts.has(date)) classes.push("sg-timesheet-cal-period");
          const credited = t && t.creditedMs > 0 && !future ? t.creditedMs : 0;
          const labelParts = [shortDate(date)];
          if (credited > 0) labelParts.push(`${formatHours(msToMinutes(credited), display)} hours`);
          if (entry?.dto.override) labelParts.push(OVERRIDE_LABELS[entry.dto.override.type]);
          if (t?.needsReview) labelParts.push("needs review");
          if (periodStarts.has(date)) labelParts.push("timesheet period starts");
          if (paydays.has(date)) labelParts.push("timesheet due");
          return (
            <li key={date} className={classes.join(" ")}>
              <Link to={paths.day(date)} aria-label={labelParts.join(", ")}>
                <span className="wa-split">
                  <span className="sg-timesheet-cal-num">{dayOfMonth(date)}</span>
                  {t?.needsReview ? (
                    <wa-icon name="circle-exclamation" className="sg-timesheet-cal-flag"></wa-icon>
                  ) : paydays.has(date) ? (
                    <wa-icon name="file-signature" className="sg-timesheet-cal-pay"></wa-icon>
                  ) : null}
                </span>
                <span className="sg-timesheet-cal-hours">
                  {credited > 0
                    ? formatHours(msToMinutes(credited), display)
                    : entry?.dto.override
                      ? OVERRIDE_LABELS[entry.dto.override.type]
                      : ""}
                </span>
                <span
                  className={`sg-timesheet-bar sg-timesheet-bar-${bar.state}`}
                  style={{ "--sg-timesheet-fill": String(bar.fill) } as CSSProperties}
                ></span>
              </Link>
            </li>
          );
        })}
      </ol>
      <p className="wa-caption-s sg-quiet wa-cluster wa-gap-m">
        <span className="sg-timesheet-legend-period">Period starts</span>
        <span className="wa-cluster wa-gap-2xs">
          <wa-icon name="file-signature"></wa-icon> Timesheet due
        </span>
      </p>
    </section>
  );
}

function DayList({
  entries,
  tags,
  display,
  now,
  filtered,
}: {
  entries: Entry[];
  tags: readonly TagDto[];
  display: DisplayPrefs;
  now: Instant;
  filtered: boolean;
}) {
  if (entries.length === 0) {
    return (
      <EmptyState icon="calendar-days">
        {filtered ? "No days match." : "Nothing logged this month yet."}
      </EmptyState>
    );
  }
  return (
    <ul className="wa-stack wa-gap-xs wa-list-plain sg-timesheet-list">
      {entries.map(({ dto, totals }) => {
        const cell = exportCell(totals, display);
        return (
          <li key={dto.date}>
            <Link to={paths.day(dto.date)} className="sg-timesheet-list-item wa-stack wa-gap-2xs">
              <span className="wa-split wa-gap-s">
                <span className="wa-cluster wa-gap-xs">
                  <strong>{shortDate(dto.date)}</strong>
                  {dto.override ? (
                    <wa-tag size="s" variant="neutral" appearance="outlined">
                      {OVERRIDE_LABELS[dto.override.type]}
                    </wa-tag>
                  ) : null}
                  {totals.needsReview ? (
                    <wa-badge variant="warning" appearance="filled-outlined">
                      needs review
                    </wa-badge>
                  ) : null}
                  {dto.edited || dto.manual ? (
                    <wa-badge variant="neutral" appearance="outlined">
                      edited
                    </wa-badge>
                  ) : null}
                </span>
                <span className="sg-timesheet-list-hours">{cell === "" ? "–" : cell}</span>
              </span>
              <DayTimeline day={dto} now={now} tags={tags} clock={display.clockFormat} size="s" />
              {!dto.exists && !dto.override && totals.targetMs > 0 ? (
                <span className="wa-caption-s sg-quiet">Nothing punched</span>
              ) : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
