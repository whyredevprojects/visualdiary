import type WaRadioGroup from "@awesome.me/webawesome/dist/components/radio-group/radio-group.js";
import type { ReactNode } from "react";
import type { EntryDto } from "../../shared/api";
import {
  type EntryType,
  FEEL_MAX,
  FEEL_MIN,
  type IntentionOutcome,
  PROMPTS,
} from "../../shared/domain";
import { formatShortDate } from "../lib/dates";
import { OUTCOME_LABELS, stoneLabel } from "../lib/write-steps";
import { useDeselectable } from "./ui";

export const TYPE_META: Record<
  EntryType | "week" | "month",
  { label: string; icon: string; variant: "regular" | "solid"; tone: string }
> = {
  morning: { label: "Morning", icon: "sun", variant: "regular", tone: "morning" },
  evening: { label: "Evening", icon: "moon", variant: "regular", tone: "evening" },
  week: { label: "Weekly review", icon: "calendar-week", variant: "solid", tone: "weekly" },
  month: { label: "Monthly review", icon: "calendar", variant: "regular", tone: "monthly" },
};

export function TypeLabel({ type, suffix }: { type: keyof typeof TYPE_META; suffix?: ReactNode }) {
  const meta = TYPE_META[type];
  return (
    <span className={`tm-type-label tm-tone-${meta.tone}`}>
      <wa-icon name={meta.icon} variant={meta.variant}></wa-icon>
      <span>
        {meta.label}
        {suffix ? <span className="tm-quiet"> · {suffix}</span> : null}
      </span>
    </span>
  );
}

/** A single stone as a small pebble with its label (never colour alone). */
export function Stone({
  feel,
  withLabel = true,
  size = "s",
}: {
  feel: number;
  withLabel?: boolean;
  size?: "xs" | "s";
}) {
  const label = feel <= 1 ? "Rough" : feel >= 5 ? "Good" : `${feel} of 5`;
  return (
    <span className="tm-stone-inline">
      <span
        className={`tm-pebble tm-pebble-${size}`}
        style={{ background: `var(--tm-mood-${Math.round(feel)})` }}
        role="img"
        aria-label={`How the day felt: ${stoneLabel(Math.round(feel))}`}
      />
      {withLabel ? <span className="wa-caption-m tm-quiet">{label}</span> : null}
    </span>
  );
}

/** The five stones (evening, "How did today feel?"). Deselectable. */
export function StonePicker({
  value,
  onChange,
  label,
}: {
  value: number | null;
  onChange: (value: number | null) => void;
  label: string;
}) {
  const deselect = useDeselectable();
  const values = Array.from({ length: FEEL_MAX - FEEL_MIN + 1 }, (_, i) => i + FEEL_MIN);
  return (
    <div className="tm-stones">
      <wa-radio-group
        label={label}
        orientation="horizontal"
        value={value === null ? "" : String(value)}
        className="tm-hide-label tm-stones-group"
        onChange={(e) => {
          const next = Number((e.target as WaRadioGroup).value);
          deselect.markChanged();
          if (next >= FEEL_MIN && next <= FEEL_MAX) onChange(next);
        }}
      >
        {values.map((v) => (
          <wa-radio
            key={v}
            value={String(v)}
            className={`tm-stone tm-stone-${v}`}
            onClick={() => {
              if (deselect.clickClears(value === v)) onChange(null);
            }}
          >
            <span className="wa-visually-hidden">{stoneLabel(v)}</span>
          </wa-radio>
        ))}
      </wa-radio-group>
      <div className="tm-stones-ends wa-split" aria-hidden="true">
        <span>Rough</span>
        <span>Good</span>
      </div>
    </div>
  );
}

export function OutcomeTag({ outcome }: { outcome: IntentionOutcome }) {
  const variant = outcome === "held" ? "brand" : outcome === "partly" ? "warning" : "neutral";
  return (
    <wa-tag size="s" variant={variant} appearance="filled" pill>
      {OUTCOME_LABELS[outcome]}
    </wa-tag>
  );
}

export function WrittenLater() {
  return (
    <wa-tag size="s" appearance="filled" variant="neutral">
      Written later
    </wa-tag>
  );
}

function Answer({ prompt, text }: { prompt: string; text: string }) {
  if (!text.trim()) return null;
  return (
    <div className="tm-answer">
      <p className="wa-caption-m tm-quiet">{prompt}</p>
      <p className="tm-answer-text">{text}</p>
    </div>
  );
}

/** Read-only rendering of a daily entry's answers (text, never inputs). */
export function EntryAnswers({ entry, compact = false }: { entry: EntryDto; compact?: boolean }) {
  if (entry.type === "morning" && entry.form === "short") {
    return (
      <div className={compact ? "wa-stack wa-gap-s" : "wa-stack wa-gap-m"}>
        <Answer prompt="Today's intention" text={entry.doDifferently} />
      </div>
    );
  }
  const p = entry.type === "morning" ? PROMPTS.morningFull : PROMPTS.evening;
  return (
    <div className={compact ? "wa-stack wa-gap-s" : "wa-stack wa-gap-m"}>
      <Answer prompt={p.wentWell} text={entry.wentWell} />
      <Answer prompt={p.didntGo} text={entry.didntGo} />
      <Answer prompt={p.doDifferently} text={entry.doDifferently} />
      {entry.type === "evening" && (entry.intentionOutcome || entry.feel) ? (
        <div className="wa-cluster wa-gap-m">
          {entry.intentionOutcome ? <OutcomeTag outcome={entry.intentionOutcome} /> : null}
          {entry.feel ? <Stone feel={entry.feel} /> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Outlined, flat entry card with a type accent (journal, day view). */
export function EntryCard({
  entry,
  showDate = false,
  actions,
  compact = false,
}: {
  entry: EntryDto;
  showDate?: boolean;
  actions?: ReactNode;
  compact?: boolean;
}) {
  return (
    <wa-card
      appearance="outlined"
      className={`tm-entry-card tm-accent-${TYPE_META[entry.type].tone}`}
    >
      <div slot="header" className="wa-split wa-gap-s">
        <TypeLabel type={entry.type} suffix={showDate ? formatShortDate(entry.date) : undefined} />
        <div className="wa-cluster wa-gap-xs">
          {entry.status === "draft" ? (
            <wa-tag size="s" appearance="outlined" variant="neutral">
              Draft
            </wa-tag>
          ) : null}
          {entry.backfilled ? <WrittenLater /> : null}
          {actions}
        </div>
      </div>
      <EntryAnswers entry={entry} compact={compact} />
    </wa-card>
  );
}
