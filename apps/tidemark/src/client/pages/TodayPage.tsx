import type WaButton from "@awesome.me/webawesome/dist/components/button/button.js";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { EntryDto, NudgeSettingDto, OpenReviewDto, TodayDto } from "../../shared/api";
import type { EntryType, PeriodType } from "../../shared/domain";
import { TYPE_META, TypeLabel } from "../components/entries";
import { JottingsToday } from "../components/jottings";
import { deviceTimeZone } from "../components/RequireAuth";
import { LoadError, PageHeader, SkeletonCards } from "../components/ui";
import { useLocalFlag } from "../hooks/useLocalFlag";
import { formatLongDate, formatMonth, formatWeekTitle, greeting, isoWeekday } from "../lib/dates";
import { useMeData, useToday, useUpdateSettings } from "../lib/queries";
import { showToast } from "../lib/toast";
import { entryState, hourInZone, primaryEntry } from "../lib/today";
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
}: {
  type: EntryType;
  entry: EntryDto | null;
  primary: boolean;
  today: TodayDto;
}) {
  const navigate = useNavigate();
  const state = entryState(entry);
  const tone = TYPE_META[type].tone;

  if (state === "done") {
    return (
      <div className={`tm-done-line tm-tone-${tone}`}>
        <wa-icon name="check"></wa-icon>
        <span>
          {type === "morning" ? "Intention set. See you this evening." : "That's today. Rest well."}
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

/** The nudge that goes with each kind of review. */
const REVIEW_NUDGE = { week: "weekly", month: "monthly" } as const;

function ReviewCard({
  review,
  focusHide,
  onHidden,
}: {
  review: OpenReviewDto;
  /** Moves focus to the Hide button, e.g. after Undo brought the card back. */
  focusHide: boolean;
  /** Called once hiding has saved, with the nudge as it was before. */
  onHidden: (previousNudge: NudgeSettingDto) => void;
}) {
  const navigate = useNavigate();
  const { settings } = useMeData();
  const update = useUpdateSettings();
  const hideButton = useRef<WaButton>(null);
  const busy = useRef(false);

  useEffect(() => {
    const el = hideButton.current;
    // wa-button forwards focus to its inner <button>, which exists only once rendered.
    if (focusHide && el) void el.updateComplete.then(() => el.focus());
  }, [focusHide]);
  const type = review.periodType;
  const isWeek = type === "week";
  const title = isWeek ? formatWeekTitle(review.periodKey) : formatMonth(review.periodKey);

  // Hiding the card also turns its nudge off, in one save; not optimistic,
  // so the card stays put if the save fails.
  const hide = async () => {
    if (busy.current) return; // a double click sends one PATCH
    busy.current = true;
    const kind = REVIEW_NUDGE[type];
    const previous = settings.nudges[kind];
    try {
      await update.mutateAsync({
        reviewsOnToday: { [type]: false },
        nudges: { [kind]: { ...previous, enabled: false } },
      });
      onHidden(previous);
    } catch {
      showToast("Couldn't hide that just now.");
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
                hideButton.current = el;
              }}
              size="s"
              appearance="plain"
              variant="neutral"
              loading={update.isPending}
              onClick={() => void hide()}
            >
              <wa-icon slot="start" name="eye-slash" variant="regular"></wa-icon>
              Hide
              <span className="wa-visually-hidden"> {isWeek ? "weekly" : "monthly"} reviews</span>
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

/** Stands in for a review card the user just hid, with a way back. */
function ReviewHiddenLine({
  type,
  previousNudge,
  onRestored,
}: {
  type: PeriodType;
  previousNudge: NudgeSettingDto;
  onRestored: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const update = useUpdateSettings();
  const busy = useRef(false);
  const label = type === "week" ? "Weekly" : "Monthly";

  useEffect(() => {
    ref.current?.focus();
  }, []);

  const undo = async () => {
    if (busy.current) return; // a double click sends one PATCH
    busy.current = true;
    try {
      await update.mutateAsync({
        reviewsOnToday: { [type]: true },
        nudges: { [REVIEW_NUDGE[type]]: previousNudge },
      });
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
      <wa-icon name="eye-slash" variant="regular"></wa-icon>
      <span>
        {label} reviews are hidden, and their nudge is off. Turn them back on in{" "}
        <Link to={`${paths.settings()}#reviews`}>Settings</Link>.
      </span>
      <wa-button
        size="s"
        appearance="plain"
        variant="neutral"
        loading={update.isPending}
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
  // Reviews hidden during this visit, with the nudge each had before, so the
  // card's place shows an Undo line instead (not persisted).
  const [hiddenHere, setHiddenHere] = useState<Partial<Record<PeriodType, NudgeSettingDto>>>({});
  // The kind whose card Undo just brought back, to put focus on its Hide button.
  const [restored, setRestored] = useState<PeriodType | null>(null);
  const { week, month } = settings.reviewsOnToday;

  // Turned back on elsewhere (Undo, Settings in another tab): drop the line.
  useEffect(() => {
    setHiddenHere((h) => {
      const shownAgain = (["week", "month"] as const).filter((k) => (k === "week" ? week : month));
      if (!shownAgain.some((k) => h[k])) return h;
      const next = { ...h };
      for (const k of shownAgain) delete next[k];
      return next;
    });
  }, [week, month]);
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
  const morning = entryState(t.morning);
  const evening = entryState(t.evening);
  const primary = primaryEntry(hour, morning, evening);
  const secondary: EntryType | null =
    primary === null ? null : primary === "morning" ? "evening" : "morning";
  // The newest open review of each kind is enough; older ones live in the Journal.
  const reviews = (["week", "month"] as const)
    .map((type) => t.openReviews.find((r) => r.periodType === type && r.status !== "done"))
    .filter((r): r is OpenReviewDto => r !== undefined)
    .filter((r) => settings.reviewsOnToday[r.periodType] || hiddenHere[r.periodType]);
  // "The week's last entry" only on the week's last working day (as on the
  // completion screen): last week's review stays open well into this week.
  const weekLastEntry =
    settings.reviewsOnToday.week &&
    isoWeekday(t.date) === Math.max(...settings.workingDays, 0) &&
    t.openReviews.some((r) => r.periodType === "week" && r.status !== "done");

  return (
    <div className="wa-stack wa-gap-xl">
      <PageHeader eyebrow={formatLongDate(t.date)} title={greeting(hour)} />
      <Notices today={t} />
      <IntentionStrip today={t} />
      <JottingsToday today={t} />
      {primary === null ? (
        <div className="tm-all-done wa-stack wa-gap-s">
          <p className="tm-prompt tm-prompt-s">
            {weekLastEntry
              ? "That's the week's last entry. The review is open when you want it."
              : "That's today. Rest well."}
          </p>
        </div>
      ) : (
        <div className="wa-stack wa-gap-l">
          <EntryCardToday
            type={primary}
            entry={primary === "morning" ? t.morning : t.evening}
            primary
            today={t}
          />
          {secondary ? (
            <EntryCardToday
              type={secondary}
              entry={secondary === "morning" ? t.morning : t.evening}
              primary={false}
              today={t}
            />
          ) : null}
        </div>
      )}
      {reviews.length > 0 ? (
        <div className="wa-stack wa-gap-l">
          {reviews.map((r) => {
            const type = r.periodType;
            const previousNudge = hiddenHere[type];
            return previousNudge && !settings.reviewsOnToday[type] ? (
              <ReviewHiddenLine
                key={`${type}-hidden`}
                type={type}
                previousNudge={previousNudge}
                onRestored={() => {
                  setHiddenHere(({ [type]: _, ...rest }) => rest);
                  setRestored(type);
                }}
              />
            ) : (
              <ReviewCard
                key={`${type}-${r.periodKey}`}
                review={r}
                focusHide={restored === type}
                onHidden={(previous) => {
                  setRestored(null);
                  setHiddenHere((h) => ({ ...h, [type]: previous }));
                }}
              />
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
