/**
 * The furnace door: the countdown, its ring, the state in words, the finish
 * line and the week line (concept §3 "Now", theming.md §1 "Hero states").
 * Always a dark panel, in both schemes. The ring fills as hours are banked;
 * the digits count down, then up with "+" in blue flame.
 */

import type { CSSProperties } from "react";
import type { SettingsDto, TagDto } from "../../../shared/api/common";
import {
  type DayTotals,
  describeBalance,
  formatClock,
  formatCountdown,
  formatDurationHm,
  type Instant,
  spokenDuration,
  type WeekLine,
} from "../../../shared/domain";
import {
  formatMinSec,
  type HeroState,
  heatOf,
  isStrike,
  lunchTimerOf,
  ringValueOf,
  strikeText,
} from "../../../shared/now/model";

export interface HeroProps {
  totals: DayTotals;
  state: HeroState;
  now: Instant;
  timeZone: string;
  settings: SettingsDto;
  tags: readonly TagDto[];
  week: WeekLine;
  finishAt: Instant | null;
  leaveEvenAt: Instant | null;
  /** Scheduled start today, for "starts at 09:00" before clocking in. */
  expectedStart: Instant | null;
  openSegmentStart: Instant | null;
}

/** Each character in its own fixed cell, so nothing shifts as digits tick. */
function Digits({ text }: { text: string }) {
  return (
    <span className="sg-now-digits" aria-hidden="true">
      {[...text].map((ch, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: positions are the identity of digit cells
          key={i}
          className={/\d/.test(ch) ? "sg-now-cell" : "sg-now-cell sg-now-cell-sep"}
        >
          {ch}
        </span>
      ))}
    </span>
  );
}

function StateLine(props: HeroProps) {
  const { totals: t, now, timeZone, settings, tags } = props;
  const clock = (at: Instant) => formatClock(at, timeZone, settings.display.clockFormat);
  if (isStrike(t, now)) {
    return <p className="sg-now-state sg-now-state-strong">{strikeText(t.targetMs)}</p>;
  }
  switch (t.state) {
    case "not_started":
      if (t.targetMs === 0)
        return <p className="sg-now-state">Day off · everything counts as over</p>;
      return (
        <p className="sg-now-state">
          Not started
          {props.expectedStart !== null ? ` · starts ${clock(props.expectedStart)}` : ""}
        </p>
      );
    case "working":
      if (t.remainingMs === 0) {
        return <p className="sg-now-state">over · counts toward the week</p>;
      }
      return (
        <p className="sg-now-state">
          Working since {props.openSegmentStart !== null ? clock(props.openSegmentStart) : "—"}
        </p>
      );
    case "lunch": {
      const lunch = lunchTimerOf(t, now);
      if (!lunch?.paid) return <p className="sg-now-state">At lunch · unpaid</p>;
      if (lunch.leftMs > 0) {
        return (
          <p className="sg-now-state">
            At lunch · {formatMinSec(lunch.leftMs)} of {formatMinSec(lunch.totalMs)} left
          </p>
        );
      }
      return (
        <p className="sg-now-state">
          Lunch is over · {formatMinSec(lunch.overrunMs, false)} unpaid
        </p>
      );
    }
    case "away": {
      const tagId = t.openAbsence?.tagId ?? null;
      const tag = tagId ? tags.find((x) => x.id === tagId) : undefined;
      return (
        <p className="sg-now-state">
          <wa-icon name="pause" label="Paused"></wa-icon> Stepped out
          {tag ? (
            <span
              className="sg-now-state-tag"
              style={{ "--sg-now-tag": `var(--sg-${tag.color})` } as CSSProperties}
            >
              {" "}
              · {tag.name}
            </span>
          ) : null}
          {t.openAbsence ? ` · since ${clock(t.openAbsence.start)}` : ""}
        </p>
      );
    }
    case "done":
      return <p className="sg-now-state">Done for today</p>;
  }
}

function FinishLine(props: HeroProps) {
  const { totals: t, timeZone, settings } = props;
  const clock = (at: Instant) => formatClock(at, timeZone, settings.display.clockFormat);
  if (t.state === "done") {
    const parts = [`${formatDurationHm(t.creditedMs)} credited`];
    if (t.overtimeMs > 0) parts.push(`+${formatDurationHm(t.overtimeMs)} over`);
    else if (t.shortfallMs > 0) parts.push(`${formatDurationHm(t.shortfallMs)} short`);
    if (t.zeroAt !== null) parts.push(`hit zero at ${clock(t.zeroAt)}`);
    return <p className="sg-now-finish">{parts.join(" · ")}</p>;
  }
  if (t.state === "not_started") {
    return <p className="sg-now-finish">Clock in to start the countdown</p>;
  }
  if (props.finishAt === null) {
    return t.zeroAt !== null ? (
      <p className="sg-now-finish">Hit zero at {clock(t.zeroAt)}</p>
    ) : null;
  }
  const strong = props.state === "final";
  return (
    <p className={strong ? "sg-now-finish sg-now-finish-strong" : "sg-now-finish"}>
      Done at {clock(props.finishAt)}
      {settings.display.showEvenTime && props.leaveEvenAt !== null
        ? ` · even for the week at ${clock(props.leaveEvenAt)}`
        : ""}
    </p>
  );
}

export function WeekLineText({ week }: { week: WeekLine }) {
  const balance = describeBalance(week.aheadMs);
  return (
    <p className="sg-now-week">
      Week {formatDurationHm(week.creditedMs)} of {formatDurationHm(week.targetMs)} ·{" "}
      <strong>{balance}</strong>
    </p>
  );
}

export function Hero(props: HeroProps) {
  const { totals: t, state, now, settings } = props;
  const digits = formatCountdown(t.remainingMs, t.overtimeMs, settings.display.countdownSeconds);
  const lunch = lunchTimerOf(t, now);
  const ringLabel =
    t.targetMs > 0
      ? `${spokenDuration(Math.min(t.creditedMs, t.targetMs))} of ${spokenDuration(t.targetMs)}`
      : `${spokenDuration(t.creditedMs)} worked on a day off`;
  const spoken =
    t.remainingMs > 0
      ? `${spokenDuration(t.remainingMs)} left`
      : t.overtimeMs > 0
        ? `${spokenDuration(t.overtimeMs)} over`
        : "Target reached";
  const strike = isStrike(t, now) && settings.display.celebrations;

  return (
    <section
      className={
        strike ? "sg-hero wa-dark sg-now-hero sg-now-strike" : "sg-hero wa-dark sg-now-hero"
      }
      data-state={state}
      style={{ "--sg-heat": heatOf(t) } as CSSProperties}
      aria-label="Today's countdown"
    >
      <StateLine {...props} />
      <div className="sg-now-dial">
        <wa-progress-ring className="sg-now-ring" value={ringValueOf(t)} label={ringLabel}>
          <span className="sg-now-readout">
            <span role="timer" className="wa-visually-hidden">
              {spoken}
            </span>
            {state === "away" ? (
              <wa-icon name="pause" className="sg-now-pause" label="Paused"></wa-icon>
            ) : null}
            <Digits text={digits} />
            {t.remainingMs === 0 && t.overtimeMs > 0 ? (
              <span className="sg-now-over-label">over</span>
            ) : lunch?.paid && lunch.leftMs > 0 ? (
              <span className="sg-now-lunch-timer">{formatMinSec(lunch.leftMs)}</span>
            ) : (
              <span className="sg-now-left-label">
                {t.state === "not_started" ? "to go" : "left"}
              </span>
            )}
          </span>
        </wa-progress-ring>
        {lunch?.paid ? (
          <wa-progress-ring
            className="sg-now-lunch-ring"
            value={lunch.value}
            label={`Lunch: ${spokenDuration(lunch.leftMs)} left`}
          ></wa-progress-ring>
        ) : null}
      </div>
      <FinishLine {...props} />
    </section>
  );
}
