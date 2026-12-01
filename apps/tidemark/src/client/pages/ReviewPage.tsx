import type WaSwitch from "@awesome.me/webawesome/dist/components/switch/switch.js";
import type WaTextarea from "@awesome.me/webawesome/dist/components/textarea/textarea.js";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { ReviewDetailDto, ReviewDto } from "../../shared/api";
import { LIMITS, PERIOD_TYPES, type PeriodType, PROMPTS } from "../../shared/domain";
import { monthKey as monthKeySchema, weekKey as weekKeySchema } from "../../shared/schemas";
import { CoachSlot } from "../components/coach";
import { OutcomeTag, TypeLabel } from "../components/entries";
import { FocusLayout } from "../components/Shell";
import { LoadError, SkeletonCards } from "../components/ui";
import { saveStateText, useAutosave } from "../hooks/useAutosave";
import { useLocalFlag } from "../hooks/useLocalFlag";
import { useDesktop } from "../hooks/useMediaQuery";
import { ApiError } from "../lib/api";
import {
  addDays,
  formatMonth,
  formatShortDate,
  formatTime,
  formatWeekTitle,
  weekKeyOf,
} from "../lib/dates";
import { drafts, localWins, reviewDraftKey } from "../lib/local-drafts";
import { invalidateAfterReview, saveReview, useMeData, useReview } from "../lib/queries";
import { showCounter, stoneLabel } from "../lib/write-steps";
import { paths } from "../paths";
import { NotFoundPage } from "./NotFoundPage";

type Answers = [string, string, string, string];

const isPeriod = (v: string | undefined): v is PeriodType =>
  (PERIOD_TYPES as readonly string[]).includes(v ?? "");

export function ReviewPage() {
  const { type, key } = useParams();
  const valid =
    isPeriod(type) &&
    key !== undefined &&
    (type === "week"
      ? weekKeySchema.safeParse(key).success
      : monthKeySchema.safeParse(key).success);
  if (!valid) return <NotFoundPage />;
  return <ReviewLoader key={`${type}-${key}`} type={type} periodKey={key} />;
}

function title(type: PeriodType, key: string) {
  return type === "week" ? formatWeekTitle(key) : formatMonth(key);
}

function ReviewLoader({ type, periodKey }: { type: PeriodType; periodKey: string }) {
  const review = useReview(type, periodKey);
  const label = <TypeLabel type={type} />;
  if (review.isPending) {
    return (
      <FocusLayout label={label} closeTo={paths.today()}>
        <div className="tm-write-column tm-review">
          <h1 className="tm-prompt">{title(type, periodKey)}</h1>
          <SkeletonCards count={2} />
        </div>
      </FocusLayout>
    );
  }
  if (review.isError) {
    return (
      <FocusLayout label={label} closeTo={paths.today()}>
        <div className="tm-write-column tm-review">
          <h1 className="tm-prompt">{title(type, periodKey)}</h1>
          <LoadError
            message="Couldn't load this review. Try again."
            onRetry={() => void review.refetch()}
          />
        </div>
      </FocusLayout>
    );
  }
  return <ReviewScreen detail={review.data} />;
}

function opensCopy(detail: ReviewDetailDto, timeZone: string): string {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    ...(detail.periodType === "month" ? { day: "numeric", month: "long" } : {}),
    timeZone,
  });
  let when: string;
  try {
    when = fmt.format(new Date(detail.window.opensAt)).replace(",", "");
  } catch {
    when = detail.periodType === "week" ? "Friday" : "the last working day of the month";
  }
  return `Opens ${when} at noon.`;
}

function ReviewScreen({ detail }: { detail: ReviewDetailDto }) {
  const me = useMeData();
  const navigate = useNavigate();
  const isWeek = detail.periodType === "week";
  const noun = isWeek ? "week" : "month";
  const open = detail.window.state === "open";
  const [editing, setEditing] = useState(false);
  const [justDone, setJustDone] = useState(false);

  const header = (
    <div className="wa-stack wa-gap-2xs">
      <div className="wa-split">
        <Link to={paths.review(detail.periodType, detail.prevKey)} className="wa-caption-m">
          <wa-icon name="chevron-left"></wa-icon> Previous {noun}
        </Link>
        {detail.nextKey ? (
          <Link to={paths.review(detail.periodType, detail.nextKey)} className="wa-caption-m">
            Next {noun} <wa-icon name="chevron-right"></wa-icon>
          </Link>
        ) : null}
      </div>
      <h1 className="tm-prompt">{title(detail.periodType, detail.periodKey)}</h1>
    </div>
  );
  const label = <TypeLabel type={detail.periodType} />;

  if (detail.window.state === "not_open") {
    return (
      <FocusLayout label={label} closeTo={paths.today()}>
        <div className="tm-write-column tm-review">
          {header}
          <div className="tm-empty wa-stack wa-align-items-center wa-gap-m">
            <wa-icon name="bell" variant="regular" className="tm-empty-icon"></wa-icon>
            <p>{opensCopy(detail, me.settings.timeZone)}</p>
          </div>
        </div>
      </FocusLayout>
    );
  }

  const review = detail.review;
  const showForm = open && (editing || !review || review.status !== "done");
  const coachTouchpoint = isWeek ? "weekly" : "monthly";
  const enough = isWeek
    ? detail.preRead.entries.length >= 3
    : detail.preRead.weeklyReviews.length >= 2;

  return (
    <FocusLayout label={label} closeTo={paths.today()}>
      <div className="tm-write-column tm-review wa-stack wa-gap-xl">
        {header}
        <CoachSlot
          target={{ kind: "review", periodType: detail.periodType, periodKey: detail.periodKey }}
          auto={me.coach.touchpoints[coachTouchpoint] && enough && !review?.private}
          excluded={review?.private ?? false}
          askLabel={isWeek ? "Summarise my week" : "Summarise my month"}
        />
        <PreRead detail={detail} />
        {!open && !review ? (
          <p className="tm-empty-line tm-quiet">This {noun} wasn't reviewed.</p>
        ) : null}
        {showForm ? (
          <ReviewForm
            detail={detail}
            onDone={() => {
              setEditing(false);
              setJustDone(true);
            }}
          />
        ) : review ? (
          <ReviewRead
            review={review}
            type={detail.periodType}
            onEdit={open ? () => setEditing(true) : null}
            justDone={justDone}
          />
        ) : null}
        {!showForm ? (
          <div className="tm-write-actions tm-write-actions-end">
            <wa-button
              variant="brand"
              appearance="outlined"
              size="l"
              onClick={() => navigate(paths.today())}
            >
              Close
            </wa-button>
          </div>
        ) : null}
      </div>
    </FocusLayout>
  );
}

/** Jottings shown per day in the weekly pre-read; the rest are a link away. */
const PRE_READ_JOTTINGS = 5;

function PreRead({ detail }: { detail: ReviewDetailDto }) {
  const desktop = useDesktop();
  const isWeek = detail.periodType === "week";
  const pre = detail.preRead;
  const feelByDate = new Map(pre.feel.map((f) => [f.date, f.feel]));
  const reflected = new Set(pre.entries.map((e) => e.date));
  const days: string[] = [];
  if (isWeek) for (let d = detail.from; d <= detail.to; d = addDays(d, 1)) days.push(d);
  const lines = pre.entries
    .filter((e) => e.wentWell.trim() || e.didntGo.trim())
    .sort((a, b) =>
      a.date === b.date ? (a.type === "morning" ? -1 : 1) : a.date < b.date ? -1 : 1,
    );
  // "Day by day" groups each date's entries and jottings; a day with only
  // jottings is listed too (it still isn't a reflected day).
  const dayByDay = [...new Set([...lines, ...pre.jottings].map((x) => x.date))]
    .sort()
    .map((date) => ({
      date,
      entries: lines.filter((e) => e.date === date),
      jottings: pre.jottings.filter((j) => j.date === date),
    }));

  return (
    <div className="wa-stack wa-gap-m">
      {pre.entries.length === 0 ? (
        <wa-callout variant="neutral" appearance="filled" size="s">
          <wa-icon slot="icon" name="circle-info"></wa-icon>
          No entries this {isWeek ? "week" : "month"}. You can still write a review.
        </wa-callout>
      ) : null}
      <wa-details
        appearance="filled"
        summary={isWeek ? "Your week" : "Your month"}
        open={desktop}
        className="tm-preread"
      >
        <div className="wa-stack wa-gap-l wa-body-s">
          {isWeek ? (
            <section className="wa-stack wa-gap-xs">
              <h2 className="wa-caption-m tm-quiet">
                {pre.daysReflected === 1
                  ? "1 day reflected"
                  : `${pre.daysReflected} days reflected`}
              </h2>
              <ul className="tm-week-stones wa-list-plain">
                {days.map((d) => {
                  const feel = feelByDate.get(d);
                  return (
                    <li key={d} className="wa-stack wa-gap-3xs wa-align-items-center">
                      <span
                        className={`tm-pebble tm-pebble-s${reflected.has(d) ? "" : " tm-pebble-hollow"}`}
                        style={feel ? { background: `var(--tm-mood-${Math.round(feel)})` } : {}}
                        role="img"
                        aria-label={`${formatShortDate(d)}: ${reflected.has(d) ? (feel ? stoneLabel(Math.round(feel)) : "reflected") : "no entry"}`}
                      />
                      <span className="wa-caption-s tm-quiet" aria-hidden="true">
                        {formatShortDate(d).slice(0, 2)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : pre.feel.length > 0 ? (
            <section className="wa-stack wa-gap-xs">
              <h2 className="wa-caption-m tm-quiet">How days felt</h2>
              <ul className="tm-month-stones wa-list-plain">
                {pre.feel.map((f) => (
                  <li key={f.date}>
                    <span
                      className="tm-pebble tm-pebble-xs"
                      style={{ background: `var(--tm-mood-${Math.round(f.feel)})` }}
                      role="img"
                      aria-label={`${formatShortDate(f.date)}: ${stoneLabel(Math.round(f.feel))}`}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {pre.intentions.length > 0 ? (
            <section className="wa-stack wa-gap-xs">
              <h2 className="wa-caption-m tm-quiet">Intentions</h2>
              <ul className="wa-stack wa-gap-xs wa-list-plain">
                {pre.intentions.map((i) => (
                  <li key={i.date} className="wa-cluster wa-gap-xs">
                    <span className="tm-quiet">{formatShortDate(i.date)}</span>
                    <em className="tm-intention-quote">{i.text}</em>
                    {i.outcome ? <OutcomeTag outcome={i.outcome} /> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {isWeek && dayByDay.length > 0 ? (
            <section className="wa-stack wa-gap-xs">
              <h2 className="wa-caption-m tm-quiet">Day by day</h2>
              <ul className="wa-stack wa-gap-m wa-list-plain">
                {dayByDay.map((d) => (
                  <li key={d.date} className="wa-stack wa-gap-2xs tm-preread-day">
                    <Link to={paths.day(d.date)} className="wa-caption-m">
                      {formatShortDate(d.date)}
                    </Link>
                    {d.entries.map((e) => (
                      <div key={e.id} className="wa-stack wa-gap-3xs">
                        <span className="wa-caption-s tm-quiet">
                          {e.type === "morning" ? "Morning" : "Evening"}
                        </span>
                        {e.wentWell.trim() ? <p>Went well: {e.wentWell}</p> : null}
                        {e.didntGo.trim() ? <p>Didn't go: {e.didntGo}</p> : null}
                      </div>
                    ))}
                    {d.jottings.length > 0 ? (
                      <ul className="wa-stack wa-gap-3xs wa-list-plain tm-preread-jots">
                        {d.jottings.slice(0, PRE_READ_JOTTINGS).map((j) => (
                          <li key={j.id}>
                            <span className="tm-quiet">{formatTime(j.localTime)}</span> {j.text}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {d.jottings.length > PRE_READ_JOTTINGS ? (
                      <Link to={paths.day(d.date)} className="wa-caption-m">
                        {d.jottings.length - PRE_READ_JOTTINGS} more that day
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {!isWeek ? (
            <section className="wa-stack wa-gap-xs">
              <h2 className="wa-caption-m tm-quiet">Weekly reviews</h2>
              {pre.weeklyReviews.length === 0 ? (
                <p className="tm-quiet">No weekly reviews this month.</p>
              ) : (
                <ul className="wa-stack wa-gap-s wa-list-plain">
                  {pre.weeklyReviews.map((r) => (
                    <li key={r.periodKey} className="wa-stack wa-gap-3xs">
                      <Link to={paths.review("week", r.periodKey)} className="wa-caption-m">
                        {formatWeekTitle(r.periodKey)}
                      </Link>
                      {r.answers[0].trim() ? <p>{r.answers[0]}</p> : null}
                      {r.answers[3].trim() ? <p>Do differently: {r.answers[3]}</p> : null}
                    </li>
                  ))}
                </ul>
              )}
              <Link to={paths.review("week", weekKeyOf(detail.to))} className="wa-caption-m">
                The month's last weekly review
              </Link>
            </section>
          ) : null}
        </div>
      </wa-details>
    </div>
  );
}

function ReviewForm({ detail, onDone }: { detail: ReviewDetailDto; onDone: () => void }) {
  const me = useMeData();
  const qc = useQueryClient();
  const prompts = detail.periodType === "week" ? PROMPTS.week : PROMPTS.month;
  const existing = detail.review;
  const status = existing?.status === "done" ? "done" : "draft";
  const [initial] = useState(() => {
    const local = drafts.get(reviewDraftKey(me.user.id, detail.periodType, detail.periodKey));
    if (local?.kind === "review" && localWins(local, existing?.updatedAt ?? null)) {
      return { answers: [...local.input.answers] as Answers, private: local.input.private };
    }
    return {
      answers: (existing?.answers ? [...existing.answers] : ["", "", "", ""]) as Answers,
      private: existing?.private ?? false,
    };
  });
  const [answers, setAnswers] = useState<Answers>(initial.answers);
  const [isPrivate, setPrivate] = useState(initial.private);
  const [emptyNotice, setEmptyNotice] = useState(false);
  const saver = useAutosave({
    toLocal: (
      input: { answers: Answers; status: "draft" | "done"; private: boolean },
      savedAt,
    ) => ({
      kind: "review" as const,
      userId: me.user.id,
      periodType: detail.periodType,
      periodKey: detail.periodKey,
      input,
      savedAt,
    }),
    send: (input: { answers: Answers; status: "draft" | "done"; private: boolean }) =>
      saveReview(detail.periodType, detail.periodKey, input),
    onSaved: (review: ReviewDto) => invalidateAfterReview(qc, review),
  });
  const hasText = answers.some((a) => a.trim() !== "");

  function change(index: number, value: string) {
    const next = [...answers] as Answers;
    next[index] = value;
    setAnswers(next);
    setEmptyNotice(false);
    if (next.some((a) => a.trim() !== ""))
      saver.schedule({ answers: next, status, private: isPrivate });
  }

  async function done() {
    if (!hasText) {
      setEmptyNotice(true);
      return;
    }
    try {
      await saver.saveNow({ answers, status: "done", private: isPrivate });
      onDone();
    } catch (error) {
      if (error instanceof ApiError && error.isNetwork) onDone();
    }
  }

  const statusText = saveStateText(saver.state);
  return (
    <form
      className="wa-stack wa-gap-2xl"
      onSubmit={(e) => {
        e.preventDefault();
        void done();
      }}
    >
      {prompts.map((prompt, i) => (
        <div key={prompt} className="wa-stack wa-gap-m">
          <h2 className="tm-prompt tm-prompt-s" id={`q${i}`}>
            {prompt}
          </h2>
          <wa-textarea
            label={prompt}
            value={answers[i] ?? ""}
            maxlength={LIMITS.reviewAnswerMax}
            rows={3}
            resize="auto"
            with-count={showCounter(answers[i]?.length ?? 0, LIMITS.reviewAnswerMax)}
            className="tm-answer-field tm-hide-label"
            onInput={(e) => change(i, (e.target as WaTextarea).value ?? "")}
          ></wa-textarea>
        </div>
      ))}
      {me.coach.configured ? (
        <wa-switch
          checked={isPrivate}
          hint="The coach won't see this review, now or later."
          onChange={(e) => {
            const value = (e.target as WaSwitch).checked;
            setPrivate(value);
            if (hasText) saver.schedule({ answers, status, private: value });
          }}
        >
          Keep this review from the coach
        </wa-switch>
      ) : null}
      {saver.state === "error" ? (
        <wa-callout variant="warning" appearance="filled" size="s" role="alert">
          <wa-icon slot="icon" name="cloud-arrow-up"></wa-icon>
          <div className="wa-split wa-gap-s">
            <span>Couldn't save just now. Your text is still here.</span>
            <wa-button
              size="s"
              appearance="outlined"
              variant="neutral"
              onClick={() =>
                void saver.saveNow({ answers, status, private: isPrivate }).catch(() => undefined)
              }
            >
              Retry
            </wa-button>
          </div>
        </wa-callout>
      ) : null}
      {emptyNotice ? (
        <p className="wa-body-s tm-quiet" role="status">
          Write a line in any answer to save this review.
        </p>
      ) : null}
      <div className="tm-sticky-footer">
        <p className="tm-status wa-caption-m" aria-live="polite">
          {statusText}
        </p>
        <wa-button type="submit" variant="brand" size="l" loading={saver.state === "saving"}>
          Done
        </wa-button>
      </div>
    </form>
  );
}

function ReviewRead({
  review,
  type,
  onEdit,
  justDone,
}: {
  review: ReviewDto;
  type: PeriodType;
  onEdit: (() => void) | null;
  justDone: boolean;
}) {
  const { coach } = useMeData();
  const [hintDismissed, dismissHint] = useLocalFlag("coach-hint-review");
  const prompts = type === "week" ? PROMPTS.week : PROMPTS.month;
  return (
    <section className="wa-stack wa-gap-xl" aria-label="Your review">
      {justDone ? (
        <p className="tm-prompt tm-prompt-s tm-fade-in" role="status">
          {type === "week"
            ? "Week noted. Monday starts fresh."
            : "Month noted. Next month starts fresh."}
        </p>
      ) : null}
      {justDone && type === "week" && !coach.configured && !hintDismissed ? (
        <p className="wa-body-s tm-quiet wa-split wa-gap-xs tm-hint">
          <span>
            Want a second perspective? You can add an AI coach in{" "}
            <Link to={paths.coachSettings()}>Settings</Link>.
          </span>
          <wa-button size="s" appearance="plain" variant="neutral" onClick={dismissHint}>
            <wa-icon name="xmark" label="Dismiss"></wa-icon>
          </wa-button>
        </p>
      ) : null}
      {prompts.map((prompt, i) =>
        review.answers[i]?.trim() ? (
          <div key={prompt} className="wa-stack wa-gap-xs">
            <h2 className="wa-caption-m tm-quiet">{prompt}</h2>
            <p className="tm-answer-text">{review.answers[i]}</p>
          </div>
        ) : null,
      )}
      {onEdit ? (
        <div>
          <wa-button variant="brand" appearance="plain" onClick={onEdit}>
            <wa-icon slot="start" name="pen"></wa-icon>
            Edit
          </wa-button>
        </div>
      ) : null}
    </section>
  );
}
