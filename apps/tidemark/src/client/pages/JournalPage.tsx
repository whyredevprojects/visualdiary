import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { EntryDto, JottingDto, ReviewSummaryDto } from "../../shared/api";
import type { PeriodType } from "../../shared/domain";
import { EntryCard, TypeLabel } from "../components/entries";
import { JOTTING_META, JottingResultCard } from "../components/jottings";
import { EmptyState, LoadError, PageHeader, Segmented, SkeletonCards } from "../components/ui";
import { type DaySummary, monthGrid, summariseDays, timeline } from "../lib/calendar";
import { addMonths, formatLongDate, formatMonth, monthKeyOf, monthRange } from "../lib/dates";
import { jottingCountLabel } from "../lib/jottings";
import { useEntries, useJottings, useReviews, useSearch, useToday } from "../lib/queries";
import { stoneLabel } from "../lib/write-steps";
import { paths } from "../paths";

type View = "days" | "weeks" | "months";
const VIEWS = [
  { value: "days", label: "Days" },
  { value: "weeks", label: "Weeks" },
  { value: "months", label: "Months" },
] as const;

function deviceToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const EMPTY = "Nothing here yet. Your entries will gather here.";

export function JournalPage() {
  const [params, setParams] = useSearchParams();
  const view = (
    ["days", "weeks", "months"].includes(params.get("view") ?? "") ? params.get("view") : "days"
  ) as View;
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  return (
    <div className="wa-stack wa-gap-xl">
      <PageHeader title="Journal" />
      <div className="wa-stack wa-gap-m">
        <Segmented
          label="Show"
          value={view}
          options={VIEWS}
          onChange={(v) => {
            const next = new URLSearchParams(params);
            if (v && v !== "days") next.set("view", v);
            else next.delete("view");
            setParams(next, { replace: true });
          }}
        />
        <wa-input
          type="search"
          label="Search your journal"
          placeholder="Search your journal"
          value={query}
          with-clear
          className="tm-hide-label"
          onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
        >
          <wa-icon slot="start" name="magnifying-glass"></wa-icon>
        </wa-input>
      </div>
      {debounced.length >= 2 ? (
        <SearchResults q={debounced} />
      ) : view === "days" ? (
        <DaysView />
      ) : (
        <ReviewsList type={view === "weeks" ? "week" : "month"} />
      )}
    </div>
  );
}

function SearchResults({ q }: { q: string }) {
  const search = useSearch(q);
  if (search.isPending) return <SkeletonCards count={2} />;
  if (search.isError)
    return (
      <LoadError
        message="Couldn't search just now. Try again."
        onRetry={() => void search.refetch()}
      />
    );
  if (search.data.length === 0) {
    return <EmptyState>Nothing in your journal mentions “{q}”.</EmptyState>;
  }
  return (
    <section className="wa-stack wa-gap-l" aria-label="Search results">
      <p className="wa-caption-m tm-quiet" aria-live="polite">
        {search.data.length === 1 ? "One result" : `${search.data.length} results`}
      </p>
      {search.data.map((r) =>
        r.kind === "jotting" ? (
          <JottingResultCard key={`j-${r.jotting.id}`} jotting={r.jotting} />
        ) : (
          <Link key={r.entry.id} to={paths.day(r.entry.date)} className="tm-card-link">
            <EntryCard entry={r.entry} showDate compact />
          </Link>
        ),
      )}
    </section>
  );
}

function DaysView() {
  const [params, setParams] = useSearchParams();
  const today = useToday();
  const todayDate = today.data?.date ?? deviceToday();
  const currentMonth = monthKeyOf(todayDate);
  const month = /^\d{4}-\d{2}$/.test(params.get("month") ?? "")
    ? (params.get("month") as string)
    : currentMonth;
  const { from, to } = monthRange(month);
  const entries = useEntries(from, to);
  const jottings = useJottings(from, to);

  const go = (key: string) => {
    const next = new URLSearchParams(params);
    if (key === currentMonth) next.delete("month");
    else next.set("month", key);
    setParams(next, { replace: true });
  };

  return (
    <div className="wa-stack wa-gap-xl">
      <section className="wa-stack wa-gap-m" aria-labelledby="month-title">
        <div className="wa-split">
          <h2 id="month-title" className="wa-heading-m">
            {formatMonth(month)}
          </h2>
          <div className="wa-cluster wa-gap-2xs">
            <wa-button
              appearance="plain"
              variant="neutral"
              onClick={() => go(addMonths(month, -1))}
            >
              <wa-icon name="chevron-left" label="Previous month"></wa-icon>
            </wa-button>
            <wa-button
              appearance="plain"
              variant="neutral"
              disabled={month >= currentMonth}
              onClick={() => go(addMonths(month, 1))}
            >
              <wa-icon name="chevron-right" label="Next month"></wa-icon>
            </wa-button>
          </div>
        </div>
        <MonthCalendar
          month={month}
          today={todayDate}
          summaries={summariseDays(entries.data ?? [])}
        />
      </section>
      {entries.isPending ? (
        <SkeletonCards count={3} />
      ) : entries.isError ? (
        <LoadError
          message="Couldn't load your journal. Try again."
          onRetry={() => void entries.refetch()}
        />
      ) : entries.data.length === 0 && (jottings.data ?? []).length === 0 ? (
        <EmptyState icon="water">{EMPTY}</EmptyState>
      ) : (
        <Timeline
          entries={entries.data}
          jottings={jottings.data ?? []}
          currentYear={todayDate.slice(0, 4)}
        />
      )}
    </div>
  );
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function MonthCalendar({
  month,
  today,
  summaries,
}: {
  month: string;
  today: string;
  summaries: Map<string, DaySummary>;
}) {
  const navigate = useNavigate();
  const weeks = monthGrid(month);
  return (
    <table className="tm-calendar">
      <caption className="wa-visually-hidden">Reflected days in {formatMonth(month)}</caption>
      <thead>
        <tr>
          {WEEKDAYS.map((d) => (
            <th key={d} scope="col" className="wa-caption-s">
              {d}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((week) => (
          <tr key={week[0]?.date}>
            {week.map((cell) => {
              const summary = summaries.get(cell.date);
              const isToday = cell.date === today;
              const future = cell.date > today;
              const day = Number(cell.date.slice(8));
              if (!cell.inMonth)
                return <td key={cell.date} className="tm-cal-out" aria-hidden="true" />;
              const label = `${formatLongDate(cell.date)}${summary ? ", reflected" : ""}${summary?.feel ? `, felt ${stoneLabel(summary.feel)}` : ""}${isToday ? ", today" : ""}`;
              return (
                <td key={cell.date}>
                  {future ? (
                    <span className="tm-cal-day tm-cal-future">{day}</span>
                  ) : (
                    <button
                      type="button"
                      className={`tm-cal-day${isToday ? " tm-cal-today" : ""}`}
                      aria-label={label}
                      onClick={() => navigate(paths.day(cell.date))}
                    >
                      <span>{day}</span>
                      {summary ? (
                        <span
                          className="tm-cal-dot"
                          style={
                            summary.feel ? { background: `var(--tm-mood-${summary.feel})` } : {}
                          }
                        />
                      ) : (
                        <span className="tm-cal-dot tm-cal-dot-empty" />
                      )}
                    </button>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Timeline({
  entries,
  jottings,
  currentYear,
}: {
  entries: EntryDto[];
  jottings: JottingDto[];
  currentYear: string;
}) {
  return (
    <section className="wa-stack wa-gap-xl" aria-label="Entries this month">
      {timeline(entries, jottings).map((group) => (
        <article key={group.date} className="wa-stack wa-gap-s">
          <h3 className="wa-heading-s">
            <Link to={paths.day(group.date)} className="tm-date-link">
              {formatLongDate(group.date, currentYear)}
            </Link>
          </h3>
          {group.entries.map((entry) => (
            <EntryCard key={entry.id} entry={entry} compact />
          ))}
          {group.jottingCount > 0 ? (
            <Link to={paths.day(group.date)} className="wa-caption-m tm-jot-count-link">
              <wa-icon name={JOTTING_META.icon} variant={JOTTING_META.variant}></wa-icon>
              {jottingCountLabel(group.jottingCount)}
            </Link>
          ) : null}
        </article>
      ))}
    </section>
  );
}

function ReviewsList({ type }: { type: PeriodType }) {
  const reviews = useReviews(type);
  if (reviews.isPending) return <SkeletonCards count={3} />;
  if (reviews.isError)
    return (
      <LoadError
        message="Couldn't load your reviews. Try again."
        onRetry={() => void reviews.refetch()}
      />
    );
  if (reviews.data.length === 0) return <EmptyState icon="water">{EMPTY}</EmptyState>;
  return (
    <section
      className="wa-stack wa-gap-m"
      aria-label={type === "week" ? "Weekly reviews" : "Monthly reviews"}
    >
      {reviews.data.map((r) => (
        <ReviewRow key={r.periodKey} review={r} />
      ))}
    </section>
  );
}

function ReviewRow({ review }: { review: ReviewSummaryDto }) {
  return (
    <Link to={paths.review(review.periodType, review.periodKey)} className="tm-card-link">
      <wa-card
        appearance="outlined"
        className={`tm-entry-card tm-accent-${review.periodType === "week" ? "weekly" : "monthly"}`}
      >
        <div slot="header" className="wa-split wa-gap-s">
          <TypeLabel type={review.periodType} suffix={review.label} />
          {review.status === "draft" ? (
            <wa-tag size="s" appearance="outlined" variant="neutral">
              Draft
            </wa-tag>
          ) : null}
        </div>
        <p className="tm-answer-text tm-clamp">{review.firstLine || "No answers yet."}</p>
      </wa-card>
    </Link>
  );
}
