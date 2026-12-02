/**
 * What the Now screen shows, derived from live DayTotals (pure, unit-tested
 * in test/unit/now-model.test.ts). Shared code with no DOM, so the unit
 * tests in workerd can import it; the Now screen (src/client) uses it. All arithmetic comes from the domain;
 * this file only decides words, states and which buttons appear.
 */

import { addDays, zonedTimeToUtc } from "@workspace/dates";
import type { WorkDayDto } from "../api/common";
import { toWorkDay } from "../api/convert";
import type { PunchAction } from "../api/now";
import {
  availableAllowance,
  type DayTotals,
  formatCountdown,
  type Instant,
  type LocalDate,
  lunchAllowanceOf,
  MINUTE,
} from "../domain";
import type { NowAction } from "./actions";

/** The actions a deep link can ask for (src/shared/now/actions.ts). */
export type DeepLinkAction = NowAction;

/** The hero's data-state (theming.md §1 "Hero states"). */
export type HeroState = "working" | "lunch" | "away" | "final" | "over";

/** The last stretch: the ring turns spark and the glow breathes. */
export const FINAL_MS = 30 * MINUTE;
/** How long "Nine hours. Done." stays after the countdown hits zero. */
export const STRIKE_MS = MINUTE;

export function heroStateOf(t: DayTotals): HeroState {
  switch (t.state) {
    case "lunch":
      return "lunch";
    case "away":
      return "away";
    case "working":
      if (t.remainingMs === 0) return "over";
      return t.remainingMs <= FINAL_MS ? "final" : "working";
    default:
      // Not started, or done: cooled metal, unless the target was met.
      if (t.overtimeMs > 0) return "over";
      return t.remainingMs === 0 && t.creditedMs > 0 ? "working" : "away";
  }
}

/** heat = credited ÷ target, 0..1 (theming.md "heat is a number"). */
export function heatOf(t: DayTotals): number {
  if (t.targetMs <= 0) return t.creditedMs > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, t.creditedMs / t.targetMs));
}

/** The ring's value, 0..100: it fills as hours are banked. */
export const ringValueOf = (t: DayTotals): number => Math.round(heatOf(t) * 1000) / 10;

/** The tab title: "3:12 left", "+0:12 over", "Done". */
export function titleOf(t: DayTotals): string | null {
  if (t.state === "not_started") return null;
  if (t.state === "done") return "Done";
  if (t.remainingMs === 0) return `${formatCountdown(0, t.overtimeMs, false)} over`;
  const left = `${formatCountdown(t.remainingMs, 0, false)} left`;
  if (t.state === "lunch") return `${left} · lunch`;
  if (t.state === "away") return `${left} · out`;
  return left;
}

const NUMBER_WORDS = [
  "Zero",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
];

/** "Nine hours. Done." for a whole-hour target; "Target reached." otherwise. */
export function strikeText(targetMs: number): string {
  const hours = targetMs / (60 * MINUTE);
  const word = Number.isInteger(hours) ? NUMBER_WORDS[hours] : undefined;
  if (!word || hours === 0) return "Target reached. Done.";
  return `${word} ${hours === 1 ? "hour" : "hours"}. Done.`;
}

/** True during the first minute after the countdown hit zero while working. */
export function isStrike(t: DayTotals, now: Instant): boolean {
  return (
    t.state === "working" && t.zeroAt !== null && now - t.zeroAt < STRIKE_MS && now >= t.zeroAt
  );
}

/** Lunch sub-timer: the allowance counting down, then the overrun. */
export interface LunchTimer {
  paid: boolean;
  /** Allowance left (0 when used up or unpaid). */
  leftMs: number;
  totalMs: number;
  /** Time beyond the allowance (lost), or the whole lunch when unpaid. */
  overrunMs: number;
  /** 0..100: how much of the allowance is left (the inner arc drains). */
  value: number;
}

export function lunchTimerOf(t: DayTotals, now: Instant): LunchTimer | null {
  const a = t.openAbsence;
  if (!a || t.state !== "lunch") return null;
  if (a.allowanceEndsAt === null || a.allowanceMs <= 0) {
    return { paid: false, leftMs: 0, totalMs: 0, overrunMs: a.overrunMs, value: 0 };
  }
  const leftMs = Math.max(0, a.allowanceEndsAt - now);
  return {
    paid: true,
    leftMs,
    totalMs: a.allowanceMs,
    overrunMs: a.overrunMs,
    value: Math.round((leftMs / a.allowanceMs) * 1000) / 10,
  };
}

/** "18:22": minutes and seconds of a short duration (rounded up while counting down). */
export function formatMinSec(ms: number, roundUp = true): string {
  const total = roundUp ? Math.ceil(Math.max(0, ms) / 1000) : Math.floor(Math.max(0, ms) / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** The buttons for the current state (concept §3 "Now"). */
export interface ActionSet {
  primary: "clock_in" | "back" | null;
  /** Lunch shows only when a paid lunch is still available today. */
  lunch: boolean;
  stepOut: boolean;
  done: boolean;
  /** "started earlier" beneath Clock in. */
  startedEarlier: boolean;
  /** Done for today: a quiet Back to work instead of the brand button. */
  quietBack: boolean;
}

export function actionsFor(t: DayTotals, lunchAvailable: boolean): ActionSet {
  const none: ActionSet = {
    primary: null,
    lunch: false,
    stepOut: false,
    done: false,
    startedEarlier: false,
    quietBack: false,
  };
  switch (t.state) {
    case "not_started":
      return { ...none, primary: "clock_in", startedEarlier: true };
    case "working":
      return { ...none, lunch: lunchAvailable, stepOut: true, done: true };
    case "lunch":
    case "away":
      return { ...none, primary: "back" };
    case "done":
      return { ...none, quietBack: true };
  }
}

/** Whether a deep-link action can run in the current state, else why not. */
export function deepLinkProblem(action: DeepLinkAction, t: DayTotals): string | null {
  switch (action) {
    case "clock_in":
      return t.state === "working" ? "You're already clocked in." : null;
    case "lunch":
    case "step_out":
      if (t.state === "working") return null;
      return t.state === "lunch" || t.state === "away"
        ? "You're already away."
        : "You're not clocked in.";
    case "back":
      // Back after Done clocks in again (the gap becomes time away).
      if (t.state === "lunch" || t.state === "away" || t.state === "done") return null;
      return t.state === "working" ? "You're already working." : "You're not clocked in.";
    case "done":
      return t.state === "working" || t.state === "lunch" || t.state === "away"
        ? null
        : "You're not clocked in.";
  }
}

/** The punch a deep-link action performs. Clock in while away means Back to work. */
export function punchForDeepLink(action: DeepLinkAction, t: DayTotals): PunchAction {
  if (action === "clock_in" && (t.state === "lunch" || t.state === "away")) return "back";
  return action;
}

/** Whether today's paid lunch is still available, from the (possibly optimistic) day. */
export function lunchAvailableOn(day: WorkDayDto): boolean {
  const d = toWorkDay(day);
  const rule = lunchAllowanceOf(d);
  return rule !== null && availableAllowance(d, rule.id) !== null;
}

/**
 * A wall-clock time ("HH:MM") on work date `date` as an instant: a time
 * before the rollover hour belongs to the next calendar morning.
 */
export function instantOnWorkDate(
  date: LocalDate,
  time: string,
  timeZone: string,
  rolloverHour: number,
): Instant {
  const hour = Number(time.slice(0, 2));
  return zonedTimeToUtc(hour < rolloverHour ? addDays(date, 1) : date, time, timeZone);
}

/** Toast text after a punch. */
export function punchToastText(action: PunchAction, clock: string, unpaidLunch: boolean): string {
  switch (action) {
    case "clock_in":
      return `Clocked in at ${clock}`;
    case "lunch":
      return unpaidLunch ? `Lunch at ${clock} (unpaid)` : `Lunch at ${clock}`;
    case "step_out":
      return `Stepped out at ${clock}`;
    case "back":
      return `Back to work at ${clock}`;
    case "done":
      return `Done for today at ${clock}`;
  }
}

/**
 * The hero's finish line while the day runs: "Done at 18:05", or "Hit zero
 * at 18:00" once today is covered. The week's even time is appended in
 * both cases (pass null to leave it out), since paying back an earlier
 * short day matters most after today's countdown has reached zero.
 */
export function finishLineText(
  finish: string | null,
  zero: string | null,
  even: string | null,
): string | null {
  const head = finish !== null ? `Done at ${finish}` : zero !== null ? `Hit zero at ${zero}` : null;
  if (head === null) return null;
  return even !== null ? `${head} · even for the week at ${even}` : head;
}

/**
 * Whether a /now?do=… deep link may punch without a tap. Any site can
 * navigate to that URL, so only a launch of the installed app (standalone
 * display mode, from a manifest shortcut or a notification) with no
 * cross-site referrer runs at once; anything else asks first.
 */
export function deepLinkRunsAtOnce(launch: {
  standalone: boolean;
  referrer: string;
  origin: string;
}): boolean {
  if (!launch.standalone) return false;
  if (launch.referrer === "") return true;
  try {
    return new URL(launch.referrer).origin === launch.origin;
  } catch {
    return false;
  }
}

/** The question a deep link asks before punching, when it has to ask. */
export function deepLinkConfirmText(action: PunchAction): string {
  switch (action) {
    case "clock_in":
      return "Clock in now?";
    case "lunch":
      return "Start lunch now?";
    case "step_out":
      return "Step out now?";
    case "back":
      return "Back to work now?";
    case "done":
      return "Finish the day now?";
  }
}
