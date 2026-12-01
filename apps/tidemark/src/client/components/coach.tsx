/**
 * The AI coach's margin notes (ai-coaching.md §6.2, §7.2–7.3). Every string
 * from the model is rendered as plain text through React (never as HTML or
 * markdown). Everything here sits in a tinted "Coach · AI" card, below the
 * user's own writing, and never writes into the user's fields.
 */

import type WaDetails from "@awesome.me/webawesome/dist/components/details/details.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import type { CoachNoteDto, CoachTarget, ExperimentDto } from "../../shared/api";
import type {
  CheckinOutcome,
  EveningNote,
  ExperimentDraft,
  MonthlySynthesis,
  MorningNote,
  Safety,
  TalkTo,
  WeeklySynthesis,
} from "../../shared/coach";
import { useLocalFlag } from "../hooks/useLocalFlag";
import { useWaEvent } from "../hooks/useWaEvent";
import { ApiError } from "../lib/api";
import {
  automaticPausedCopy,
  CHECKIN_LABEL,
  coachFailureCopy,
  OUTCOME_LABEL,
  TALK_TO_LABEL,
  VERDICT_LABEL,
} from "../lib/coach-copy";
import { formatShortDate } from "../lib/dates";
import {
  keys,
  noteScope,
  requestCoachNote,
  useAcceptExperiment,
  useCheckin,
  useCoachNotes,
  useCoachSent,
  useDeleteCoachNote,
  useExperiments,
  useMeData,
  useTalkToResponse,
  useUpdateExperiment,
} from "../lib/queries";
import { paths } from "../paths";
import { Chips } from "./ui";

/* ── Support card (crisis) ────────────────────────────────────────────── */

/**
 * CONTENT NEEDS REVIEW BY SOMEONE QUALIFIED BEFORE LAUNCH.
 *
 * App-authored support card shown when the coach flags `crisis` (and on the
 * static "Need to talk to someone?" page). Deliberately contains no phone
 * numbers, URLs or organisation names: they vary by country and a wrong one
 * is worse than none. Localised resources are to be added after review
 * (ai-coaching.md §4.3).
 */
export function SupportCard({
  standalone = false,
  headingRef,
}: {
  standalone?: boolean;
  /** Lets a caller move focus to the heading, so screen readers read the card. */
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <wa-card appearance="outlined" className="tm-support-card">
      <div className="wa-stack wa-gap-m">
        <div className="wa-cluster wa-gap-s tm-support-title">
          <wa-icon name="life-ring" variant="regular" className="tm-support-icon"></wa-icon>
          <h2 className="wa-heading-m" tabIndex={-1} ref={headingRef}>
            You don't have to carry this alone
          </h2>
        </div>
        {standalone ? (
          <p>
            Tidemark is a reflection tool. It isn't therapy, and it doesn't watch your entries for
            emergencies. If things feel heavy, a person can help.
          </p>
        ) : (
          <p>
            What you wrote sounds heavy. Tidemark is a reflection tool, not therapy, and it isn't
            the right support for this. A person can help, and you can reach out now.
          </p>
        )}
        <ul className="tm-support-list">
          <li>
            If you might be in danger, or might act on thoughts of harming yourself, contact your
            local emergency services now.
          </li>
          <li>
            Tell someone you trust how things are: a friend, someone in your family, or a colleague.
          </li>
          <li>
            A doctor, a counsellor or a local crisis line can listen and help. Your workplace may
            also offer a confidential support service.
          </li>
        </ul>
      </div>
    </wa-card>
  );
}

function StrainLine() {
  return (
    <p className="wa-caption-m tm-coach-quiet">
      This is a reflection tool, not a substitute for professional support.{" "}
      <Link to={paths.support()}>Need to talk to someone?</Link>
    </p>
  );
}

/* ── Building blocks ──────────────────────────────────────────────────── */

function CoachCardShell({
  children,
  onDismiss,
  footer,
}: {
  children: ReactNode;
  onDismiss?: () => void;
  footer?: ReactNode;
}) {
  return (
    <wa-card appearance="filled-outlined" className="tm-coach">
      <div slot="header" className="tm-coach-label">
        <wa-icon name="feather"></wa-icon>
        <span>Coach · AI</span>
      </div>
      {onDismiss ? (
        <wa-button slot="header-actions" appearance="plain" size="s" onClick={onDismiss}>
          <wa-icon name="xmark" label="Dismiss note"></wa-icon>
        </wa-button>
      ) : null}
      <div className="wa-stack wa-gap-m wa-body-s">{children}</div>
      {footer ? <div slot="footer">{footer}</div> : null}
    </wa-card>
  );
}

function EvidenceDates({ dates }: { dates: readonly string[] }) {
  if (dates.length === 0) return null;
  return (
    <span className="wa-caption-m tm-coach-quiet">
      {" "}
      Seen on{" "}
      {dates.map((d, i) => (
        <span key={d}>
          {i > 0 ? ", " : ""}
          <Link to={paths.day(d)}>{formatShortDate(d)}</Link>
        </span>
      ))}
      .
    </span>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="wa-stack wa-gap-2xs">
      <h3 className="wa-caption-m tm-coach-heading">{title}</h3>
      {children}
    </section>
  );
}

/** Accept / Edit / Not now for a proposed experiment. Nothing is recorded without a tap. */
function Proposal({
  note,
  draft,
  heading,
}: {
  note: CoachNoteDto;
  draft: ExperimentDraft;
  heading: string;
}) {
  const [dismissed, dismiss] = useLocalFlag(`proposal:${note.id}`);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(draft.title);
  const [plan, setPlan] = useState(draft.plan);
  const accept = useAcceptExperiment();

  if (accept.isSuccess) {
    return (
      <Section title={heading}>
        <p>
          Added to your experiments.{" "}
          <Link to={paths.coachMemory()}>See what the coach remembers</Link>
        </p>
      </Section>
    );
  }
  if (dismissed) return null;

  const edited = title.trim() !== draft.title || plan.trim() !== draft.plan;
  return (
    <Section title={heading}>
      {editing ? (
        <div className="wa-stack wa-gap-s">
          <wa-input
            label="Title"
            value={title}
            maxlength={60}
            onInput={(e) => setTitle((e.target as HTMLInputElement).value)}
          ></wa-input>
          <wa-textarea
            label="Plan"
            value={plan}
            maxlength={160}
            rows={2}
            resize="auto"
            onInput={(e) => setPlan((e.target as HTMLTextAreaElement).value)}
          ></wa-textarea>
        </div>
      ) : (
        <div className="wa-stack wa-gap-2xs">
          <p className="tm-coach-title">{draft.title}</p>
          <p>{draft.plan}</p>
          {draft.why ? <p className="tm-coach-quiet">{draft.why}</p> : null}
        </div>
      )}
      {accept.isError ? (
        <p className="wa-caption-m" role="alert">
          {accept.error instanceof ApiError && accept.error.code === "too_many_experiments"
            ? "You already have two experiments running. Finish or drop one first."
            : "Couldn't add it just now. Try again."}
        </p>
      ) : null}
      <div className="wa-cluster wa-gap-xs">
        <wa-button
          size="s"
          variant="brand"
          appearance="outlined"
          loading={accept.isPending}
          onClick={() =>
            accept.mutate(
              edited && title.trim() && plan.trim()
                ? { noteId: note.id, title: title.trim(), plan: plan.trim() }
                : { noteId: note.id },
            )
          }
        >
          Accept
        </wa-button>
        {!editing ? (
          <wa-button size="s" appearance="plain" variant="neutral" onClick={() => setEditing(true)}>
            <wa-icon slot="start" name="pen"></wa-icon>
            Edit
          </wa-button>
        ) : null}
        <wa-button size="s" appearance="plain" variant="neutral" onClick={dismiss}>
          Not now
        </wa-button>
      </div>
    </Section>
  );
}

function TalkToBlock({ note, talkTo }: { note: CoachNoteDto; talkTo: TalkTo }) {
  const respond = useTalkToResponse();
  const [hidden, hide] = useLocalFlag(`talkto:${note.id}`);
  if (hidden && !respond.isSuccess) return null;
  return (
    <Section title={`Someone who could help: ${TALK_TO_LABEL[talkTo.who]}`}>
      <p>{talkTo.why}</p>
      {talkTo.talkingPoints.length > 0 ? (
        <div className="wa-stack wa-gap-2xs">
          <p className="wa-caption-m tm-coach-quiet">What you could bring</p>
          <ul className="tm-coach-list">
            {talkTo.talkingPoints.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {talkTo.opener ? (
        <p>
          <span className="wa-caption-m tm-coach-quiet">A way to start: </span>
          <q className="tm-quote">{talkTo.opener}</q>
        </p>
      ) : null}
      {respond.isSuccess ? (
        <p className="wa-caption-m tm-coach-quiet" aria-live="polite">
          Thanks. Noted.
        </p>
      ) : (
        <div className="wa-cluster wa-gap-xs">
          <wa-button
            size="s"
            appearance="outlined"
            variant="brand"
            loading={respond.isPending && respond.variables?.response === "helpful"}
            onClick={() => respond.mutate({ noteId: note.id, response: "helpful" })}
          >
            Helpful
          </wa-button>
          <wa-button
            size="s"
            appearance="plain"
            variant="neutral"
            onClick={() => {
              respond.mutate({ noteId: note.id, response: "not_now" });
              hide();
            }}
          >
            Not now
          </wa-button>
          <wa-button
            size="s"
            appearance="plain"
            variant="neutral"
            onClick={() => respond.mutate({ noteId: note.id, response: "dont_suggest" })}
          >
            Don't suggest this
          </wa-button>
        </div>
      )}
    </Section>
  );
}

function resolveExperiment(
  note: CoachNoteDto,
  idOrAlias: string,
  experiments: ExperimentDto[] | undefined,
): { id: string; experiment: ExperimentDto | undefined } {
  const id = note.experimentIds[idOrAlias] ?? idOrAlias;
  return { id, experiment: experiments?.find((x) => x.id === id) };
}

function Checkin({
  note,
  date,
  checkin,
  experiments,
}: {
  note: CoachNoteDto;
  date: string;
  checkin: EveningNote["experimentCheckins"][number];
  experiments: ExperimentDto[] | undefined;
}) {
  const { id, experiment } = resolveExperiment(note, checkin.experimentId, experiments);
  const recorded = experiment?.checkins.find((c) => c.date === date);
  const mutation = useCheckin();
  const [choice, setChoice] = useState<CheckinOutcome | null>(recorded?.outcome ?? null);
  const options = (["did", "partly", "didnt"] as const).map((v) => ({
    value: v,
    label: CHECKIN_LABEL[v],
  }));
  return (
    <Section title={experiment ? `Experiment: ${experiment.title}` : "Your experiment"}>
      {recorded || mutation.isSuccess ? (
        <p aria-live="polite">Noted: {CHECKIN_LABEL[recorded?.outcome ?? choice ?? "unclear"]}.</p>
      ) : (
        <>
          <p>
            {checkin.outcome === "didnt" || checkin.outcome === "unclear"
              ? "Did you get to try this today?"
              : "Looks like you tried this today. Did it?"}
          </p>
          {checkin.evidence ? <q className="tm-quote">{checkin.evidence}</q> : null}
          <Chips
            label="How did the experiment go today?"
            hideLabel
            value={choice}
            options={options}
            onChange={(value) => {
              setChoice(value);
              if (value) mutation.mutate({ id, date, outcome: value });
            }}
          />
          {mutation.isError ? <p className="wa-caption-m">Couldn't save that. Try again.</p> : null}
        </>
      )}
    </Section>
  );
}

function ExperimentReview({
  note,
  review,
  experiments,
}: {
  note: CoachNoteDto;
  review: WeeklySynthesis["experimentReviews"][number];
  experiments: ExperimentDto[] | undefined;
}) {
  const { id, experiment } = resolveExperiment(note, review.experimentId, experiments);
  const update = useUpdateExperiment();
  const status = experiment?.status;
  return (
    <li className="wa-stack wa-gap-2xs">
      <p>
        <strong>{experiment?.title ?? "Experiment"}</strong>
        <span className="tm-coach-quiet"> · {VERDICT_LABEL[review.verdict]}</span>
      </p>
      <p>{review.note}</p>
      {review.adjustedPlan ? (
        <p>
          <span className="wa-caption-m tm-coach-quiet">Adjusted plan: </span>
          {review.adjustedPlan}
        </p>
      ) : null}
      {experiment &&
      status === "active" &&
      (review.verdict === "done" || review.verdict === "drop") ? (
        <div className="wa-cluster wa-gap-xs">
          <wa-button
            size="s"
            appearance="outlined"
            variant="neutral"
            loading={update.isPending}
            onClick={() =>
              update.mutate({ id, status: review.verdict === "done" ? "done" : "dropped" })
            }
          >
            {review.verdict === "done" ? "Mark as done" : "Let it go"}
          </wa-button>
        </div>
      ) : null}
      {experiment && status === "active" && review.verdict === "adjust" && review.adjustedPlan ? (
        <div className="wa-cluster wa-gap-xs">
          <wa-button
            size="s"
            appearance="outlined"
            variant="neutral"
            loading={update.isPending}
            onClick={() => update.mutate({ id, plan: review.adjustedPlan ?? experiment.plan })}
          >
            Use the adjusted plan
          </wa-button>
        </div>
      ) : null}
    </li>
  );
}

function SafetyFooter({ safety }: { safety: Safety }) {
  if (safety.level === "strain") return <StrainLine />;
  return null;
}

/* ── Note bodies per touchpoint ───────────────────────────────────────── */

function CrisisBody({ text, safety }: { text: string | null; safety: Safety }) {
  return (
    <>
      {text ? <p>{text}</p> : null}
      {!text && safety.note ? <p>{safety.note}</p> : null}
    </>
  );
}

function MorningBody({ note, data }: { note: CoachNoteDto; data: MorningNote }) {
  const { data: experiments } = useExperiments(data.linkToExperimentId !== null);
  const linked = data.linkToExperimentId
    ? resolveExperiment(note, data.linkToExperimentId, experiments).experiment
    : undefined;
  return (
    <>
      {data.intention?.source === "sharpened" ? (
        <Proposal
          note={note}
          draft={data.intention}
          heading="A sharper version of today's intention"
        />
      ) : null}
      {data.intention?.source === "already_concrete" ? (
        <p>Your intention is already concrete. Nothing to add.</p>
      ) : null}
      {data.intention?.source === "carried_forward" ? (
        <Section title="Carried forward">
          <p className="tm-coach-title">{data.intention.title}</p>
          <p>{data.intention.plan}</p>
        </Section>
      ) : null}
      {linked ? <p>This fits your experiment: {linked.title}.</p> : null}
      {data.nudge ? <p>{data.nudge}</p> : null}
      <SafetyFooter safety={data.safety} />
    </>
  );
}

function EveningBody({
  note,
  data,
  date,
}: {
  note: CoachNoteDto;
  data: EveningNote;
  date: string;
}) {
  const { data: experiments } = useExperiments(data.experimentCheckins.length > 0);
  return (
    <>
      <p>{data.reflection}</p>
      {data.pattern ? (
        <Section title="A pattern">
          <p>
            {data.pattern.text}
            <EvidenceDates dates={data.pattern.evidenceDates} />
          </p>
        </Section>
      ) : null}
      {data.question ? (
        <Section title="A question">
          <p className="tm-coach-question">{data.question}</p>
        </Section>
      ) : null}
      {data.experimentCheckins.map((checkin) => (
        <Checkin
          key={checkin.experimentId}
          note={note}
          date={date}
          checkin={checkin}
          experiments={experiments}
        />
      ))}
      {data.experiment ? (
        <Proposal note={note} draft={data.experiment} heading="An experiment to try" />
      ) : null}
      {data.talkTo ? <TalkToBlock note={note} talkTo={data.talkTo} /> : null}
      <SafetyFooter safety={data.safety} />
    </>
  );
}

function WeeklyBody({ note, data }: { note: CoachNoteDto; data: WeeklySynthesis }) {
  const { data: experiments } = useExperiments(data.experimentReviews.length > 0);
  return (
    <>
      <p className="tm-coach-title">{data.headline}</p>
      {data.wins.length > 0 ? (
        <Section title="What went well">
          <ul className="tm-coach-list">
            {data.wins.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Section>
      ) : null}
      {data.patterns.length > 0 ? (
        <Section title="Patterns">
          <ul className="tm-coach-list">
            {data.patterns.map((p) => (
              <li key={p.themeKey + p.text}>
                {p.text}
                {p.withinControl === "no" ? (
                  <span className="tm-coach-quiet"> Mostly outside your control.</span>
                ) : null}
                <EvidenceDates dates={p.evidenceDates} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {data.experimentReviews.length > 0 ? (
        <Section title="Your experiments">
          <ul className="tm-coach-list tm-coach-list-plain">
            {data.experimentReviews.map((r) => (
              <ExperimentReview
                key={r.experimentId}
                note={note}
                review={r}
                experiments={experiments}
              />
            ))}
          </ul>
        </Section>
      ) : null}
      {data.focus ? (
        <Proposal note={note} draft={data.focus} heading="One focus for next week" />
      ) : null}
      {data.question ? (
        <Section title="A question">
          <p className="tm-coach-question">{data.question}</p>
        </Section>
      ) : null}
      {data.talkTo ? <TalkToBlock note={note} talkTo={data.talkTo} /> : null}
      <SafetyFooter safety={data.safety} />
    </>
  );
}

function MonthlyBody({ note, data }: { note: CoachNoteDto; data: MonthlySynthesis }) {
  const { data: experiments } = useExperiments(data.experimentOutcomes.length > 0);
  const trend = {
    new: "New",
    recurring: "Recurring",
    easing: "Easing",
    resolved: "Resolved",
  } as const;
  return (
    <>
      <p className="tm-coach-title">{data.headline}</p>
      <p>{data.arc}</p>
      {data.strengths.length > 0 ? (
        <Section title="Strengths">
          <ul className="tm-coach-list">
            {data.strengths.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </Section>
      ) : null}
      {data.patterns.length > 0 ? (
        <Section title="Patterns">
          <ul className="tm-coach-list">
            {data.patterns.map((p) => (
              <li key={p.themeKey + p.text}>
                {p.text} <span className="tm-coach-quiet">· {trend[p.trend]}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {data.experimentOutcomes.length > 0 ? (
        <Section title="Experiments this month">
          <ul className="tm-coach-list">
            {data.experimentOutcomes.map((o) => {
              const { experiment } = resolveExperiment(note, o.experimentId, experiments);
              return (
                <li key={o.experimentId}>
                  <strong>{experiment?.title ?? "Experiment"}</strong>
                  <span className="tm-coach-quiet"> · {OUTCOME_LABEL[o.outcome]}</span>. {o.note}
                </li>
              );
            })}
          </ul>
        </Section>
      ) : null}
      {data.nextMonth ? (
        <Section title="For next month">
          <p className="tm-coach-title">{data.nextMonth.theme}</p>
          <p>First step: {data.nextMonth.firstStep}</p>
        </Section>
      ) : null}
      {data.question ? (
        <Section title="A question">
          <p className="tm-coach-question">{data.question}</p>
        </Section>
      ) : null}
      {data.talkTo ? <TalkToBlock note={note} talkTo={data.talkTo} /> : null}
      <SafetyFooter safety={data.safety} />
    </>
  );
}

/* ── Transparency ─────────────────────────────────────────────────────── */

function WhatWasSent({ noteId }: { noteId: string }) {
  const [el, setEl] = useState<WaDetails | null>(null);
  const [opened, setOpened] = useState(false);
  useWaEvent(el, "wa-show", (e) => {
    if (e.target === el) setOpened(true);
  });
  const sent = useCoachSent(noteId, opened);
  return (
    <wa-details ref={setEl} summary="What was sent" appearance="plain" className="tm-sent">
      {sent.isPending && opened ? <wa-spinner></wa-spinner> : null}
      {sent.isError ? <p className="wa-caption-m">Couldn't load this just now.</p> : null}
      {sent.data ? (
        <div className="wa-stack wa-gap-s">
          <p className="wa-caption-m tm-coach-quiet">
            Sent to {sent.data.model} with your key · {sent.data.inputTokens.toLocaleString()}{" "}
            tokens in, {sent.data.outputTokens.toLocaleString()} out. The instructions the coach
            follows are the same for everyone.
          </p>
          <pre className="tm-sent-text">{sent.data.sentText}</pre>
        </div>
      ) : null}
    </wa-details>
  );
}

/* ── A note ───────────────────────────────────────────────────────────── */

export function CoachNote({ note }: { note: CoachNoteDto }) {
  const [dismissed, dismiss] = useLocalFlag(`note:${note.id}`);
  const remove = useDeleteCoachNote();
  if (dismissed) return null;

  const { output } = note;
  const safety = output.data.safety;
  const date = note.target.kind === "entry" ? note.target.date : "";
  let body: ReactNode;
  if (safety.level === "crisis") {
    const text =
      output.touchpoint === "evening"
        ? output.data.reflection
        : output.touchpoint === "morning"
          ? output.data.nudge
          : output.data.headline;
    body = <CrisisBody text={text} safety={safety} />;
  } else if (output.touchpoint === "morning") body = <MorningBody note={note} data={output.data} />;
  else if (output.touchpoint === "evening")
    body = <EveningBody note={note} data={output.data} date={date} />;
  else if (output.touchpoint === "weekly") body = <WeeklyBody note={note} data={output.data} />;
  else body = <MonthlyBody note={note} data={output.data} />;

  return (
    <div className="wa-stack wa-gap-m">
      <CoachCardShell
        onDismiss={dismiss}
        footer={
          <div className="wa-stack wa-gap-2xs">
            <WhatWasSent noteId={note.id} />
            <div className="wa-cluster wa-gap-xs">
              <wa-button
                size="s"
                appearance="plain"
                variant="neutral"
                loading={remove.isPending}
                onClick={() => remove.mutate(note.id)}
              >
                <wa-icon slot="start" name="trash-can" variant="regular"></wa-icon>
                Delete note
              </wa-button>
            </div>
          </div>
        }
      >
        {body}
      </CoachCardShell>
      {safety.level === "crisis" ? <SupportCard /> : null}
    </div>
  );
}

/* ── The slot: fetch, request, retry ──────────────────────────────────── */

function sameTarget(a: CoachTarget, b: CoachTarget): boolean {
  if (a.kind === "entry" && b.kind === "entry") return a.date === b.date && a.type === b.type;
  if (a.kind === "review" && b.kind === "review")
    return a.periodType === b.periodType && a.periodKey === b.periodKey;
  return false;
}

/**
 * Shows the coach's note for an entry or review, if any; requests one
 * automatically (`auto`) or on a tap. Renders nothing unless the coach is
 * configured and switched on. Failures are one quiet inline line. While the
 * coach is paused for credit or a spend cap, nothing is requested on its
 * own: the paused line offers "Try now" instead (§7.5).
 */
export function CoachSlot({
  target,
  auto,
  askLabel,
  excluded = false,
}: {
  target: CoachTarget;
  auto: boolean;
  askLabel: string;
  /** The entry is kept from the coach: show nothing, request nothing. */
  excluded?: boolean;
}) {
  const { coach } = useMeData();
  const qc = useQueryClient();
  const active = coach.configured && coach.enabled && !excluded;
  const scope =
    target.kind === "entry"
      ? noteScope.day(target.date)
      : noteScope.period(target.periodType, target.periodKey);
  const notes = useCoachNotes(scope, active);
  const pausedCopy = automaticPausedCopy(coach.pausedReason);
  const request = useMutation({
    mutationFn: (trigger: "auto" | "manual") =>
      requestCoachNote({ target, regenerate: false, trigger }),
    onSuccess: (note) => {
      if (!note) return;
      qc.setQueryData<CoachNoteDto[]>(keys.coachNotes(scope), (list) => [
        note,
        ...(list ?? []).filter((n) => n.id !== note.id),
      ]);
      void qc.invalidateQueries({ queryKey: keys.me });
    },
  });
  const mine = (notes.data ?? []).filter((n) => sameTarget(n.target, target));
  const latest = mine.sort((a, b) => b.createdAt - a.createdAt)[0];

  // One automatic request per mount, once we know there's no note yet.
  const requested = useRef(false);
  const shouldAuto = active && auto && !pausedCopy && notes.isSuccess && !latest;
  useEffect(() => {
    if (shouldAuto && !requested.current) {
      requested.current = true;
      request.mutate("auto");
    }
  }, [shouldAuto, request]);

  if (!active) return null;

  if (latest) return <CoachNote note={latest} />;

  if (request.isPending) {
    return (
      <p className="tm-coach-pending wa-caption-m" aria-live="polite">
        <wa-spinner></wa-spinner> The coach is reading…
      </p>
    );
  }

  // Too little text to say anything useful: the coach stays quiet.
  if (request.isSuccess && request.data === null) return null;

  if (request.isError) {
    const err = request.error instanceof ApiError ? request.error : null;
    const copy = coachFailureCopy(
      err?.coachError ?? null,
      target.kind === "entry" ? "entry" : "review",
    );
    // Deterministic backstop (§4.3): show the support card even without a note.
    if (err?.safetyBackstop) return <SupportCard />;
    if (!copy) return null;
    return (
      <div className="tm-coach-failure wa-cluster wa-gap-s" role="status">
        <wa-icon name="feather" className="tm-coach-failure-icon"></wa-icon>
        <span className="wa-caption-m">{copy.message}</span>
        {copy.linkToSettings ? (
          <Link to={paths.coachSettings()} className="wa-caption-m">
            Open coach settings
          </Link>
        ) : null}
        {copy.retryable ? (
          <wa-button
            size="s"
            appearance="plain"
            variant="neutral"
            onClick={() => request.mutate("manual")}
          >
            <wa-icon slot="start" name="rotate-right"></wa-icon>
            Retry
          </wa-button>
        ) : null}
      </div>
    );
  }

  if (notes.isPending) return null;

  if (pausedCopy) {
    return (
      <div className="tm-coach-failure wa-cluster wa-gap-s" role="status">
        <wa-icon name="feather" className="tm-coach-failure-icon"></wa-icon>
        <span className="wa-caption-m">{pausedCopy}</span>
        <Link to={paths.coachSettings()} className="wa-caption-m">
          Open coach settings
        </Link>
        <wa-button
          size="s"
          appearance="plain"
          variant="neutral"
          onClick={() => request.mutate("manual")}
        >
          <wa-icon slot="start" name="rotate-right"></wa-icon>
          Try now
        </wa-button>
      </div>
    );
  }

  return (
    <div>
      <wa-button
        variant="brand"
        appearance="plain"
        size="s"
        onClick={() => request.mutate("manual")}
      >
        <wa-icon slot="start" name="feather"></wa-icon>
        {askLabel}
      </wa-button>
    </div>
  );
}
