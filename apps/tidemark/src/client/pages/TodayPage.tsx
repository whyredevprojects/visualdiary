import type WaButton from "@awesome.me/webawesome/dist/components/button/button.js";
import { useQueryClient } from "@tanstack/react-query";
import { Fragment, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { EntryDto, OpenReviewDto, TodayDto } from "../../shared/api";
import {
  ENTRY_TYPES,
  type EntryType,
  type PeriodType,
  POINT_OF_PERIOD,
  type Routine,
  type Weekday,
} from "../../shared/domain";
import { reviewOpenDate, reviewWindow, shiftPeriod } from "../../shared/periods";
import { TYPE_META, TypeLabel } from "../components/entries";
import { JottingsToday } from "../components/jottings";
import { deviceTimeZone } from "../components/RequireAuth";
import { LoadError, PageHeader, SkeletonCards } from "../components/ui";
import { useLocalFlag } from "../hooks/useLocalFlag";
import {
  formatLongDate,
  formatMonth,
  formatWeekTitle,
  greeting,
  isoWeekday,
  weekNumber,
} from "../lib/dates";
import {
  refreshToday,
  useMeData,
  useSkipReview,
  useToday,
  useUpdateSettings,
} from "../lib/queries";
import { showToast } from "../lib/toast";
import { entryState, hourInZone, primaryEntry, routineOf } from "../lib/today";
import { completionLine } from "../lib/write-steps";
import { paths } from "../paths";

function TimeZoneBanner({ stored }: { stored: string }) {
  const device = deviceTimeZone();
  const [kept, keep] = useLocalFlag(`zone-keep:${device}:${stored}`);
  const update = useUpdateSettings();
  if (!device || device === stored || kept || update.isSuccess) return null;
  const pretty = (z: string) => z.replace(/_/g, " ");
  return (
    <wa-callout variant="brand" appearance="filled" size="s">
      <wa-icon slot="icon" name="bell" variant="regular"></wa-icon>
      <div className="wa-stack wa-gap-s">
        <span>You seem to be in {pretty(device)}. Move your nudges to local time?</span>
        <div className="wa-cluster wa-gap-xs">
          <wa-button
            size="s"
            variant="brand"
            loading={update.isPending}
            onClick={() => update.mutate({ timeZone: device })}
          >
            Update
          </wa-button>
          <wa-button size="s" appearance="plain" variant="neutral" onClick={keep}>
            Keep {pretty(stored)}
          </wa-button>
        </div>
      </div>
    </wa-callout>
  );
}

function Notices({ today }: { today: TodayDto }) {
  const { settings } = useMeData();
  const paused = settings.pausedUntil && settings.pausedUntil >= today.date;
  return (
    <>
      <TimeZoneBanner stored={settings.timeZone} />
      {paused && settings.pausedUntil ? (
        <wa-callout variant="neutral" appearance="filled" size="s">
          <wa-icon slot="icon" name="bell-slash" variant="regular"></wa-icon>
          Nudges are paused until {formatLongDate(settings.pausedUntil)}. Enjoy the time away.
        </wa-callout>
      ) : null}
    </>
  );
}

function IntentionStrip({ today }: { today: TodayDto }) {
  if (!today.intention?.text.trim()) return null;
  return (
    <section className="tm-intention" aria-labelledby="intention-label">
      <p id="intention-label" className="wa-caption-m tm-quiet">
        Today's intention
      </p>
      <p className="tm-intention-text">{today.intention.text}</p>
    </section>
  );
}

const TITLES: Record<EntryType, string> = {
  morning: "Morning reflection",
  evening: "Evening reflection",
};

function EntryCardToday({
  type,
  entry,
  primary,
  today,
  routine,
}: {
  type: EntryType;
  entry: EntryDto | null;
  primary: boolean;
  today: TodayDto;
  routine: Routine;
}) {
  const navigate = useNavigate();
  const state = entryState(entry);
  const tone = TYPE_META[type].tone;

  if (state === "done") {
    return (
      <div className={`tm-done-line tm-tone-${tone}`}>
        <wa-icon name="check"></wa-icon>
        <span>
          {completionLine(type, { weekReviewOpen: false, isLastWorkingDayOfWeek: false, routine })}
        </span>
        <wa-button
          size="s"
          appearance="plain"
          variant="neutral"
          onClick={() => navigate(paths.day(today.date))}
        >
          View
        </wa-button>
      </div>
    );
  }

  const offDay = !today.isWorkingDay;
  let line: string;
  if (state === "draft") line = "Pick up where you left off.";
  else if (offDay) line = "A day off. Write if you'd like.";
  else if (today.firstRun && primary) line = "Your first reflection takes about two minutes.";
  else if (type === "morning")
    line = today.lastEvening
      ? "A minute to set today's intention."
      : `A quick look back at ${today.lastWorkingDayLabel}, then one thing for today.`;
  else line = "How did today go? Three short questions.";

  const appearance = offDay ? "plain" : primary ? "filled-outlined" : "outlined";
  return (
    <wa-card
      appearance={appearance}
      className={`tm-today-card tm-accent-${tone}${primary && !offDay ? " tm-primary-card" : ""}${offDay ? " tm-muted-card" : ""}`}
    >
      <div className="wa-stack wa-gap-m">
        <div className="wa-stack wa-gap-2xs">
          <TypeLabel type={type} />
          <h2 className={primary ? "wa-heading-l" : "wa-heading-m"}>{TITLES[type]}</h2>
          <p className={offDay ? "tm-quiet" : ""}>{line}</p>
        </div>
        <div>
          <wa-button
            variant={primary && !offDay ? "brand" : "neutral"}
            appearance={primary && !offDay ? "accent" : "outlined"}
            size={primary && !offDay ? "l" : "m"}
            onClick={() => navigate(paths.write(type))}
          >
            {state === "draft" ? "Continue" : "Start"}
            <wa-icon slot="end" name="arrow-right"></wa-icon>
          </wa-button>
        </div>
      </div>
    </wa-card>
  );
}

/** The card's own title: "Week 48 · 23–29 Nov" / "November 2026". */
const reviewTitle = (r: OpenReviewDto) =>
  r.periodType === "week" ? formatWeekTitle(r.periodKey) : formatMonth(r.periodKey);

/** A quiet link's name: "Review of Week 48" / "Review of November 2026". */
const offerLabel = (r: OpenReviewDto) =>
  r.periodType === "week"
    ? `Review of Week ${weekNumber(r.periodKey)}`
    : `Review of ${formatMonth(r.periodKey)}`;

/**
 * When the review after a skipped one turns up. The card on Today may be
 * last week's (or month's), so this says when the next period opens rather
 * than assuming "next week".
 */
function nextReviewSentence(
  review: OpenReviewDto,
  today: string,
  timeZone: string,
  workingDays: readonly Weekday[],
): string {
  const type = review.periodType;
  const next = shiftPeriod(type, review.periodKey, 1);
  if (reviewWindow(type, next, timeZone, workingDays, Date.now()).state !== "not_open") {
    return "The next one is already open.";
  }
  const opens = reviewOpenDate(type, next, workingDays);
  if (opens <= today) return "The next one opens today at noon.";
  return `The next one opens ${formatLongDate(opens, today.slice(0, 4))}.`;
}

function ReviewCard({
  review,
  focusSkip,
  onSkipped,
}: {
  review: OpenReviewDto;
  /** Moves focus to the Skip button, e.g. after Undo brought the card back. */
  focusSkip: boolean;
  /** Called once the skip has saved. */
  onSkipped: () => void;
}) {
  const navigate = useNavigate();
  const skip = useSkipReview();
  const skipButton = useRef<WaButton>(null);
  const busy = useRef(false);

  useEffect(() => {
    const el = skipButton.current;
    // wa-button forwards focus to its inner <button>, which exists only once rendered.
    if (focusSkip && el) void el.updateComplete.then(() => el.focus());
  }, [focusSkip]);
  const type = review.periodType;
  const isWeek = type === "week";
  const title = reviewTitle(review);

  // Not optimistic: the card stays put if the save fails.
  const skipThis = async () => {
    if (busy.current) return; // a double click sends one request
    busy.current = true;
    try {
      await skip.mutateAsync({ type, key: review.periodKey, skip: true });
      onSkipped();
    } catch {
      showToast("Couldn't skip that just now.");
    } finally {
      busy.current = false;
    }
  };

  return (
    <wa-card
      appearance="outlined"
      className={`tm-today-card tm-accent-${isWeek ? "weekly" : "monthly"}`}
    >
      <div className="wa-stack wa-gap-m">
        <div className="wa-stack wa-gap-2xs">
          <div className="wa-split wa-align-items-center">
            <TypeLabel type={type} />
            <wa-button
              ref={(el: WaButton | null) => {
                skipButton.current = el;
              }}
              size="s"
              appearance="plain"
              variant="neutral"
              loading={skip.isPending}
              onClick={() => void skipThis()}
            >
              <wa-icon slot="start" name="forward"></wa-icon>
              Skip
              <span className="wa-visually-hidden"> the review of {title}</span>
            </wa-button>
          </div>
          <h2 className="wa-heading-m">{title}</h2>
          <p>
            {review.status === "draft"
              ? "Pick up where you left off."
              : isWeek
                ? "Your week is ready to review whenever you are."
                : "A wider look at the month, when you have ten minutes."}
          </p>
        </div>
        <div>
          <wa-button
            appearance="outlined"
            variant="neutral"
            onClick={() => navigate(paths.review(type, review.periodKey))}
          >
            {review.status === "draft"
              ? "Continue"
              : isWeek
                ? "Review the week"
                : "Review the month"}
            <wa-icon slot="end" name="arrow-right"></wa-icon>
          </wa-button>
        </div>
      </div>
    </wa-card>
  );
}

/** Stands in for a review card the user just skipped, with Undo. */
function ReviewSkippedLine({
  review,
  today,
  onRestored,
}: {
  review: OpenReviewDto;
  /** Today's journal date. */
  today: string;
  onRestored: () => void;
}) {
  const { settings } = useMeData();
  const ref = useRef<HTMLDivElement>(null);
  const skip = useSkipReview();
  const busy = useRef(false);
  const type = review.periodType;

  useEffect(() => {
    ref.current?.focus();
  }, []);

  const undo = async () => {
    if (busy.current) return; // a double click sends one request
    busy.current = true;
    try {
      await skip.mutateAsync({ type, key: review.periodKey, skip: false });
      onRestored();
    } catch {
      showToast("Couldn't undo that just now.");
    } finally {
      busy.current = false;
    }
  };

  return (
    // Focused when it appears, which announces it: no live region as well.
    <div ref={ref} className="tm-done-line" tabIndex={-1}>
      <wa-icon name="forward"></wa-icon>
      <span>
        Skipped the review of {reviewTitle(review)}.{" "}
        {nextReviewSentence(review, today, settings.timeZone, settings.workingDays)}
      </span>
      <wa-button
        size="s"
        appearance="plain"
        variant="neutral"
        loading={skip.isPending}
        onClick={() => void undo()}
      >
        Undo
      </wa-button>
    </div>
  );
}

export function TodayPage() {
  const { settings } = useMeData();
  const today = useToday();
  const qc = useQueryClient();
  // Reviews skipped during this visit: their place shows a line with Undo
  // (the skip itself lives on the server, which leaves them out of Today).
  const [skippedHere, setSkippedHere] = useState<Partial<Record<PeriodType, OpenReviewDto>>>({});
  // The review Undo just brought back: its Skip button takes focus, and it
  // shows from here until Today's data has caught up.
  const [restored, setRestored] = useState<{ review: OpenReviewDto; stamp: number } | null>(null);
  const hour = hourInZone(new Date(), settings.timeZone);

  if (today.isPending) {
    return (
      <div className="wa-stack wa-gap-xl">
        <PageHeader eyebrow=" " title={greeting(hour)} />
        <SkeletonCards count={2} line />
      </div>
    );
  }
  if (today.isError) {
    return (
      <div className="wa-stack wa-gap-xl">
        <PageHeader title={greeting(hour)} />
        <LoadError message="Couldn't load today. Try again." onRetry={() => void today.refetch()} />
      </div>
    );
  }

  const t = today.data;
  const routine = routineOf(settings);
  const entries: Record<EntryType, EntryDto | null> = { morning: t.morning, evening: t.evening };
  const states = { morning: entryState(t.morning), evening: entryState(t.evening) };
  const primary = primaryEntry(hour, states.morning, states.evening, routine);
  const hasRoutineEntry = routine.morning || routine.evening;
  // Beside the primary card: the other routine entry (its card or done line).
  // An optional entry only shows once the person has started it: a draft as
  // a card, a finished one as its done line (unless the all-done line below
  // already closes the day).
  const others = ENTRY_TYPES.filter((type) => {
    if (type === primary) return false;
    if (routine[type]) return primary !== null;
    if (states[type] === "draft") return true;
    return states[type] === "done" && !(primary === null && hasRoutineEntry);
  });
  // The newest open review of each kind is enough; older ones live in the Journal.
  // Skipped ones aren't in openReviews at all, and optional ones get no card.
  const reviews = (["week", "month"] as const).flatMap((type) => {
    if (!routine[POINT_OF_PERIOD[type]]) return [];
    const skipped = skippedHere[type];
    if (skipped) return [{ review: skipped, skipped: true }];
    const open =
      t.openReviews.find((r) => r.periodType === type && r.status !== "done") ??
      (restored?.review.periodType === type && restored.stamp === today.dataUpdatedAt
        ? restored.review
        : undefined);
    return open ? [{ review: open, skipped: false }] : [];
  });
  // Optional points that can be written now and aren't done: plain links.
  const offers = [
    ...ENTRY_TYPES.filter((type) => !routine[type] && states[type] === "none").map((type) => ({
      key: type,
      label: TITLES[type],
      to: paths.write(type),
    })),
    ...(["week", "month"] as const).flatMap((type) => {
      if (routine[POINT_OF_PERIOD[type]]) return [];
      const open = t.openReviews.find((r) => r.periodType === type && r.status !== "done");
      return open
        ? [{ key: type, label: offerLabel(open), to: paths.review(type, open.periodKey) }]
        : [];
    }),
  ];
  // The all-done line follows the day's last written entry. "The week's last
  // entry" only on the week's last working day (as on the completion
  // screen): last week's review stays open well into this week.
  const allDoneLine = completionLine(states.evening === "done" ? "evening" : "morning", {
    weekReviewOpen: t.openReviews.some((r) => r.periodType === "week" && r.status !== "done"),
    isLastWorkingDayOfWeek: isoWeekday(t.date) === Math.max(...settings.workingDays, 0),
    routine,
  });
  const nothingWaiting = !hasRoutineEntry && others.length === 0 && reviews.length === 0;

  return (
    <div className="wa-stack wa-gap-xl">
      <PageHeader eyebrow={formatLongDate(t.date)} title={greeting(hour)} />
      <Notices today={t} />
      <IntentionStrip today={t} />
      <JottingsToday today={t} />
      {primary === null && hasRoutineEntry ? (
        <div className="tm-all-done wa-stack wa-gap-s">
          <p className="tm-prompt tm-prompt-s">{allDoneLine}</p>
        </div>
      ) : null}
      {nothingWaiting ? (
        <div className="tm-all-done tm-nothing-waiting wa-stack wa-gap-s">
          <p className="tm-prompt tm-prompt-s">Nothing is waiting. Write when you'd like.</p>
        </div>
      ) : null}
      {primary !== null || others.length > 0 ? (
        <div className="wa-stack wa-gap-l">
          {primary !== null ? (
            <EntryCardToday
              type={primary}
              entry={entries[primary]}
              primary
              today={t}
              routine={routine}
            />
          ) : null}
          {others.map((type) => (
            <EntryCardToday
              key={type}
              type={type}
              entry={entries[type]}
              primary={false}
              today={t}
              routine={routine}
            />
          ))}
        </div>
      ) : null}
      {reviews.length > 0 ? (
        <div className="wa-stack wa-gap-l">
          {reviews.map(({ review: r, skipped }) => {
            const type = r.periodType;
            return skipped ? (
              <ReviewSkippedLine
                key={`${type}-skipped`}
                review={r}
                today={t.date}
                onRestored={() => {
                  setRestored({ review: r, stamp: today.dataUpdatedAt });
                  setSkippedHere(({ [type]: _, ...rest }) => rest);
                  refreshToday(qc);
                }}
              />
            ) : (
              <ReviewCard
                key={`${type}-${r.periodKey}`}
                review={r}
                focusSkip={
                  restored?.review.periodType === type && restored.review.periodKey === r.periodKey
                }
                onSkipped={() => {
                  setRestored(null);
                  setSkippedHere((h) => ({ ...h, [type]: r }));
                  refreshToday(qc);
                }}
              />
            );
          })}
        </div>
      ) : null}
      {offers.length > 0 ? (
        <p className="wa-caption-m tm-quiet tm-also">
          Also here when you want it:{" "}
          {offers.map((o, i) => (
            <Fragment key={o.key}>
              {i > 0 ? " · " : null}
              <Link to={o.to}>{o.label}</Link>
            </Fragment>
          ))}
        </p>
      ) : null}
    </div>
  );
}
