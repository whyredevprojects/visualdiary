import type WaSwitch from "@awesome.me/webawesome/dist/components/switch/switch.js";
import type WaTextarea from "@awesome.me/webawesome/dist/components/textarea/textarea.js";
import { useQueryClient } from "@tanstack/react-query";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { DayDto, EntryDto } from "../../shared/api";
import { localDate } from "../../shared/dates";
import { ENTRY_TYPES, type EntryType, INTENTION_OUTCOMES, LIMITS } from "../../shared/domain";
import { CoachSlot } from "../components/coach";
import { EntryAnswers, StonePicker, TypeLabel } from "../components/entries";
import { EarlierJottings } from "../components/jottings";
import { FocusLayout } from "../components/Shell";
import { StepDots } from "../components/StepDots";
import { Chips, LoadError, SkeletonCards } from "../components/ui";
import { saveStateText, useAutosave } from "../hooks/useAutosave";
import { ApiError } from "../lib/api";
import {
  addDays,
  formatShortDate,
  isIsoDate,
  isoWeekday,
  lastWorkingDayPhrase,
  weekdayName,
} from "../lib/dates";
import { drafts, entryDraftKey, localWins } from "../lib/local-drafts";
import { invalidateAfterEntry, saveEntry, useDay, useMeData, useToday } from "../lib/queries";
import { routineOf } from "../lib/today";
import {
  buildSteps,
  clampStep,
  completionLine,
  draftFromEntry,
  type EntryDraft,
  emptyDraft,
  hasText,
  morningForm,
  OUTCOME_LABELS,
  type Step,
  sameDraft,
  showCounter,
  withoutEndPunctuation,
} from "../lib/write-steps";
import { paths } from "../paths";
import { NotFoundPage } from "./NotFoundPage";

const isEntryType = (v: string | undefined): v is EntryType =>
  (ENTRY_TYPES as readonly string[]).includes(v ?? "");

export function WritePage() {
  const params = useParams();
  const type = params.type;
  const dateParam = params.date;
  const today = useToday();
  const date = dateParam ?? today.data?.date ?? null;
  const day = useDay(isIsoDate(date ?? undefined) ? date : null);

  if (!isEntryType(type) || (dateParam !== undefined && !isIsoDate(dateParam)))
    return <NotFoundPage />;
  const closeTo = dateParam ? paths.day(dateParam) : paths.today();
  const label = <TypeLabel type={type} suffix={date ? formatShortDate(date) : undefined} />;

  if ((!dateParam && today.isError) || day.isError) {
    return (
      <FocusLayout label={label} closeTo={closeTo}>
        <div className="tm-write-column">
          <LoadError
            message="Couldn't load this day. Try again."
            onRetry={() => {
              void today.refetch();
              void day.refetch();
            }}
          />
        </div>
      </FocusLayout>
    );
  }
  if (!day.data) {
    return (
      <FocusLayout label={label} closeTo={closeTo}>
        <div className="tm-write-column">
          <SkeletonCards count={1} line />
        </div>
      </FocusLayout>
    );
  }
  return (
    <WriteFlow
      key={`${day.data.date}-${type}`}
      type={type}
      day={day.data}
      closeTo={closeTo}
      label={label}
    />
  );
}

function initialDraft(
  userId: string,
  type: EntryType,
  day: DayDto,
): { draft: EntryDraft; restored: boolean } {
  const existing = day[type];
  const form = type === "morning" ? morningForm(day.lastEvening, existing) : null;
  // Only this account's own device copy (local-drafts.ts).
  const local = drafts.get(entryDraftKey(userId, day.date, type));
  if (local?.kind === "entry" && localWins(local, existing?.updatedAt ?? null)) {
    const { status: _status, ...rest } = local.input;
    return { draft: { ...rest, form: rest.form ?? form }, restored: true };
  }
  if (existing) return { draft: draftFromEntry(existing), restored: false };
  const draft = emptyDraft(form);
  if (form === "short" && day.lastEvening) draft.doDifferently = day.lastEvening.doDifferently;
  return { draft, restored: false };
}

function WriteFlow({
  type,
  day,
  closeTo,
  label,
}: {
  type: EntryType;
  day: DayDto;
  closeTo: string;
  label: ReactNode;
}) {
  const me = useMeData();
  const qc = useQueryClient();
  const existing = day[type];
  const [{ draft: start, restored }] = useState(() => initialDraft(me.user.id, type, day));
  const [draft, setDraft] = useState<EntryDraft>(start);
  const [savedDraft, setSavedDraft] = useState<EntryDraft | null>(
    existing && !restored ? start : null,
  );
  const [stepIndex, setStepIndex] = useState(0);
  const [completed, setCompleted] = useState(false);
  const [emptyNotice, setEmptyNotice] = useState(false);
  const status = existing?.status === "done" ? "done" : "draft";

  const lastDayPhrase = lastWorkingDayPhrase(day.date, me.settings.workingDays);
  const steps = useMemo(
    () => buildSteps(type, { intention: day.intention, lastDayPhrase }),
    [type, day.intention, lastDayPhrase],
  );

  const saver = useAutosave({
    toLocal: (input: EntryDraft & { status: "draft" | "done" }, savedAt) => ({
      kind: "entry" as const,
      userId: me.user.id,
      date: day.date,
      type,
      input: { ...input },
      savedAt,
    }),
    send: (input: EntryDraft & { status: "draft" | "done" }) => saveEntry(day.date, type, input),
    onSaved: (entry: EntryDto) => {
      setSavedDraft(draftFromEntry(entry));
      invalidateAfterEntry(qc, entry);
    },
  });

  // A device copy newer than the server's: send it once the screen opens.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once on mount
  useEffect(() => {
    if (restored && hasText(start)) saver.schedule({ ...start, status });
  }, []);

  if (!day.editable) return <ReadOnlyEntry entry={existing} label={label} closeTo={closeTo} />;

  function update(patch: Partial<EntryDraft>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    setEmptyNotice(false);
    if (hasText(next) && !(savedDraft && sameDraft(next, savedDraft))) {
      saver.schedule({ ...next, status });
    }
  }

  async function done() {
    if (!hasText(draft)) {
      setEmptyNotice(true);
      return;
    }
    try {
      await saver.saveNow({ ...draft, status: "done" });
      setCompleted(true);
    } catch (error) {
      // Offline: the device copy is marked done and syncs later.
      if (error instanceof ApiError && error.isNetwork) setCompleted(true);
    }
  }

  if (completed) {
    return (
      <Completion
        type={type}
        day={day}
        draft={draft}
        closeTo={closeTo}
        label={label}
        offline={saver.state === "offline"}
      />
    );
  }

  const coachVisible = me.coach.configured;
  const statusText = saveStateText(saver.state);
  const saveError =
    saver.state === "error" ? (
      <wa-callout variant="warning" appearance="filled" size="s" role="alert">
        <wa-icon slot="icon" name="cloud-arrow-up"></wa-icon>
        <div className="wa-split wa-gap-s">
          <span>Couldn't save just now. Your text is still here.</span>
          <wa-button
            size="s"
            appearance="outlined"
            variant="neutral"
            onClick={() => void saver.saveNow({ ...draft, status }).catch(() => undefined)}
          >
            <wa-icon slot="start" name="rotate-right"></wa-icon>
            Retry
          </wa-button>
        </div>
      </wa-callout>
    ) : null;
  const privacySwitch = coachVisible ? (
    <wa-switch
      checked={draft.private}
      hint="The coach won't see this entry, now or later."
      onChange={(e) => update({ private: (e.target as WaSwitch).checked })}
    >
      Keep this entry from the coach
    </wa-switch>
  ) : null;

  if (type === "morning" && draft.form === "short" && day.lastEvening) {
    return (
      <FocusLayout label={label} closeTo={closeTo}>
        <ShortMorning
          day={day}
          lastEvening={day.lastEvening}
          draft={draft}
          update={update}
          onDone={done}
          statusText={statusText}
          saveError={saveError}
          privacySwitch={privacySwitch}
          onFullForm={() => update({ form: "full" })}
        />
      </FocusLayout>
    );
  }

  const index = clampStep(stepIndex, steps);
  const step = steps[index] as Step;
  const last = index === steps.length - 1;
  const goNext = () => (last ? void done() : setStepIndex(index + 1));

  return (
    <FocusLayout label={label} closeTo={closeTo}>
      <div className="tm-write-column">
        {type === "evening" ? (
          <EarlierJottings
            jottings={day.jottings}
            date={day.date}
            today={localDate(Date.now(), me.settings.timeZone)}
          />
        ) : null}
        <StepDots count={steps.length} current={index} />
        <div className="tm-step tm-fade-in" key={index}>
          <StepView step={step} draft={draft} update={update} onSubmit={goNext} />
        </div>
        <div className="tm-write-meta">
          <p className="tm-status wa-caption-m" aria-live="polite">
            {statusText ? (
              <>
                <wa-icon name={saver.state === "offline" ? "cloud-arrow-up" : "check"}></wa-icon>{" "}
                {statusText}
              </>
            ) : null}
          </p>
        </div>
        {saveError}
        {last ? privacySwitch : null}
        {emptyNotice ? (
          <p className="wa-body-s tm-quiet" role="status">
            Write a line in any answer to save this entry.
          </p>
        ) : null}
        <div className="tm-write-actions">
          {index > 0 ? (
            <wa-button appearance="plain" variant="neutral" onClick={() => setStepIndex(index - 1)}>
              <wa-icon slot="start" name="arrow-left"></wa-icon>
              Back
            </wa-button>
          ) : (
            <span />
          )}
          <wa-button
            variant="brand"
            size="l"
            loading={last && saver.state === "saving"}
            onClick={goNext}
          >
            {last ? "Done" : "Next"}
            {last ? null : <wa-icon slot="end" name="arrow-right"></wa-icon>}
          </wa-button>
        </div>
      </div>
    </FocusLayout>
  );
}

function AnswerField({
  label,
  value,
  max,
  onChange,
  onSubmit,
  rows = 3,
}: {
  label: string;
  value: string;
  max: number;
  onChange: (value: string) => void;
  onSubmit: () => void;
  rows?: number;
}) {
  const [el, setEl] = useState<WaTextarea | null>(null);
  useEffect(() => {
    if (!el) return;
    // Let the step fade in, then put the cursor in the answer.
    const t = setTimeout(() => el.focus(), 60);
    return () => clearTimeout(t);
  }, [el]);
  return (
    <wa-textarea
      ref={setEl}
      label={label}
      value={value}
      maxlength={max}
      rows={rows}
      resize="auto"
      appearance="outlined"
      with-count={showCounter(value.length, max)}
      className="tm-answer-field tm-hide-label"
      onInput={(e) => onChange((e.target as WaTextarea).value ?? "")}
      onKeyDown={(e: KeyboardEvent<WaTextarea> | globalThis.KeyboardEvent) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          onSubmit();
        }
      }}
    ></wa-textarea>
  );
}

function StepView({
  step,
  draft,
  update,
  onSubmit,
}: {
  step: Step;
  draft: EntryDraft;
  update: (patch: Partial<EntryDraft>) => void;
  onSubmit: () => void;
}) {
  if (step.kind === "text") {
    return (
      <div className="wa-stack wa-gap-l">
        <h1 className="tm-prompt">{step.prompt}</h1>
        <AnswerField
          label={step.prompt}
          value={draft[step.field]}
          max={step.max}
          rows={step.max <= LIMITS.intentionMax ? 2 : 3}
          onChange={(value) => update({ [step.field]: value })}
          onSubmit={onSubmit}
        />
      </div>
    );
  }
  if (step.kind === "intentionCheck") {
    return (
      <div className="wa-stack wa-gap-l">
        <h1 className="tm-prompt">
          {step.lead} <em className="tm-intention-quote">{step.intention}</em>
        </h1>
        <Chips
          label="How did it go?"
          value={draft.intentionOutcome}
          options={INTENTION_OUTCOMES.map((o) => ({ value: o, label: OUTCOME_LABELS[o] }))}
          onChange={(v) => update({ intentionOutcome: v })}
        />
      </div>
    );
  }
  return (
    <div className="wa-stack wa-gap-l">
      <h1 className="tm-prompt">{step.prompt}</h1>
      <StonePicker label={step.prompt} value={draft.feel} onChange={(feel) => update({ feel })} />
    </div>
  );
}

function ShortMorning({
  day,
  lastEvening,
  draft,
  update,
  onDone,
  statusText,
  saveError,
  privacySwitch,
  onFullForm,
}: {
  day: DayDto;
  lastEvening: EntryDto;
  draft: EntryDraft;
  update: (patch: Partial<EntryDraft>) => void;
  onDone: () => void;
  statusText: string | null;
  saveError: ReactNode;
  privacySwitch: ReactNode;
  onFullForm: () => void;
}) {
  const lastNight = addDays(day.date, -1) === lastEvening.date;
  const when = lastNight ? "Last night" : `On ${weekdayName(lastEvening.date)}`;
  const unchanged = draft.doDifferently.trim() === lastEvening.doDifferently.trim();
  return (
    <div className="tm-write-column">
      <wa-card appearance="outlined" className="tm-entry-card tm-accent-evening tm-last-night">
        <div slot="header">
          <TypeLabel type="evening" suffix={`${when} you wrote`} />
        </div>
        <EntryAnswers entry={lastEvening} compact />
      </wa-card>
      <div className="tm-step tm-fade-in wa-stack wa-gap-l">
        <h1 className="tm-prompt">
          {when} you wanted to:{" "}
          <em className="tm-intention-quote">{withoutEndPunctuation(lastEvening.doDifferently)}</em>
          . Still true for today?
        </h1>
        <AnswerField
          label="Today's intention"
          value={draft.doDifferently}
          max={LIMITS.intentionMax}
          rows={2}
          onChange={(value) => update({ doDifferently: value })}
          onSubmit={onDone}
        />
      </div>
      <p className="tm-status wa-caption-m" aria-live="polite">
        {statusText}
      </p>
      {saveError}
      {privacySwitch}
      <div className="tm-write-actions tm-write-actions-stack">
        <wa-button appearance="plain" variant="neutral" onClick={onFullForm}>
          Answer all three questions
        </wa-button>
        <wa-button variant="brand" size="l" onClick={onDone}>
          {unchanged ? "Yes, that's today's intention" : "Set intention"}
        </wa-button>
      </div>
    </div>
  );
}

function Completion({
  type,
  day,
  draft,
  closeTo,
  label,
  offline,
}: {
  type: EntryType;
  day: DayDto;
  draft: EntryDraft;
  closeTo: string;
  label: ReactNode;
  offline: boolean;
}) {
  const me = useMeData();
  const today = useToday();
  const navigate = useNavigate();
  const workingDays = me.settings.workingDays;
  const lastWorkingDay = Math.max(...workingDays, 0);
  const line = completionLine(type, {
    // Skipped reviews aren't in openReviews, so they aren't mentioned.
    weekReviewOpen:
      today.data?.openReviews.some((r) => r.periodType === "week" && r.status !== "done") ?? false,
    isLastWorkingDayOfWeek: isoWeekday(day.date) === lastWorkingDay,
    routine: routineOf(me.settings),
  });
  return (
    <FocusLayout label={label} closeTo={closeTo}>
      <div className="tm-write-column tm-completion">
        <p className="tm-prompt tm-fade-in" role="status">
          {line}
        </p>
        {offline ? (
          <p className="tm-status wa-caption-m">
            <wa-icon name="cloud-arrow-up"></wa-icon> Saved on this device. It will sync when you're
            back online.
          </p>
        ) : (
          <CoachSlot
            target={{ kind: "entry", date: day.date, type }}
            auto={me.coach.touchpoints[type]}
            excluded={draft.private}
            askLabel="Ask the coach for a thought"
          />
        )}
        <div className="tm-write-actions tm-write-actions-end">
          <wa-button
            variant="brand"
            appearance="outlined"
            size="l"
            onClick={() => navigate(closeTo)}
          >
            Close
          </wa-button>
        </div>
      </div>
    </FocusLayout>
  );
}

function ReadOnlyEntry({
  entry,
  label,
  closeTo,
}: {
  entry: EntryDto | null;
  label: ReactNode;
  closeTo: string;
}) {
  return (
    <FocusLayout label={label} closeTo={closeTo}>
      <div className="tm-write-column wa-stack wa-gap-l">
        {entry ? (
          <EntryAnswers entry={entry} />
        ) : (
          <p className="tm-quiet">Nothing written this day.</p>
        )}
        <p className="wa-caption-m tm-quiet">Entries older than a week are kept as written.</p>
      </div>
    </FocusLayout>
  );
}
