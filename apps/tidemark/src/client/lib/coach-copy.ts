/**
 * User-facing copy for the AI coach: provider failures (ai-coaching.md §7.5),
 * tiers, talk-to targets and experiment verdicts. Pure.
 */

import type {
  CheckinOutcome,
  CoachErrorKind,
  ExperimentOutcome,
  ExperimentVerdict,
  TalkToWho,
} from "../../shared/coach";
import type { CoachTier, CoachTouchpoint } from "../../shared/domain";

export interface CoachFailureCopy {
  message: string;
  /** Show a link to Settings → AI coach (the key or plan needs attention). */
  linkToSettings: boolean;
  /** A retry can help (transient failures). */
  retryable: boolean;
}

/**
 * Maps a normalised coach error to a quiet inline line. Returns null when
 * nothing should be shown at all (coach off, entry kept from the coach).
 */
export function coachFailureCopy(
  kind: CoachErrorKind | null,
  context: "entry" | "review" = "entry",
): CoachFailureCopy | null {
  const saved = context === "entry" ? "Your entry is saved." : "Your review is saved.";
  const quiet = `The coach isn't available right now. ${saved}`;
  switch (kind) {
    case "not_configured":
    case "disabled":
    case "excluded":
      return null;
    case "invalid_key":
      return {
        message: "Your Anthropic key isn't being accepted. It may have been revoked or mistyped.",
        linkToSettings: true,
        retryable: false,
      };
    case "no_access":
      return {
        message: "This key doesn't have access to the model your plan uses.",
        linkToSettings: true,
        retryable: false,
      };
    case "no_credit":
      return {
        message: "Your Anthropic account is out of credit. Coaching is paused until you top up.",
        linkToSettings: true,
        retryable: true,
      };
    case "rate_limited":
      return {
        message: "Anthropic is limiting requests on your key right now. Try again in a minute.",
        linkToSettings: false,
        retryable: true,
      };
    case "spend_cap":
      return {
        message: "Your Anthropic spend limit has been reached for this period.",
        linkToSettings: true,
        retryable: false,
      };
    case "ceiling_reached":
      return {
        message: "The coach has reached this month's spending limit. It starts again next month.",
        linkToSettings: true,
        retryable: false,
      };
    case "bad_request":
      return {
        message: "Something went wrong on our side.",
        linkToSettings: false,
        retryable: false,
      };
    case "timeout":
      return {
        message: `The coach took too long. ${saved}`,
        linkToSettings: false,
        retryable: true,
      };
    case "refused":
      return {
        message:
          context === "entry"
            ? "The coach couldn't respond to this entry."
            : "The coach couldn't respond to this review.",
        linkToSettings: false,
        retryable: false,
      };
    default:
      // provider_down, model_missing, malformed, unknown or a network error.
      return { message: quiet, linkToSettings: false, retryable: true };
  }
}

/**
 * The inline line shown instead of an automatic request while the coach is
 * paused for credit or a spend cap (§7.5); null when automatic requests run.
 */
export function automaticPausedCopy(kind: CoachErrorKind | null): string | null {
  return kind === "no_credit" || kind === "spend_cap" ? coachPausedCopy(kind) : null;
}

/** Settings banner when the server paused the coach (CoachStateDto.pausedReason). */
export function coachPausedCopy(kind: CoachErrorKind | null): string | null {
  if (!kind || kind === "not_configured" || kind === "disabled" || kind === "excluded") return null;
  return coachFailureCopy(kind)?.message ?? null;
}

export const TIER_COPY: Record<CoachTier, { label: string; detail: string; estimate: string }> = {
  thorough: {
    label: "Thorough",
    detail: "Claude Opus 5.5 for every note. The most careful reading.",
    estimate: "about $1.35 a month",
  },
  balanced: {
    label: "Balanced",
    detail: "A quicker model for mornings, Opus for the monthly look back.",
    estimate: "about $0.75 a month",
  },
  light: {
    label: "Light",
    detail: "The smallest model throughout. Shorter, simpler notes.",
    estimate: "about $0.05 a month",
  },
};

export const TOUCHPOINT_COPY: Record<CoachTouchpoint, { label: string; hint: string }> = {
  morning: { label: "After a morning entry", hint: "Sharpens today's intention." },
  evening: { label: "After an evening entry", hint: "A short note on the day." },
  weekly: { label: "When you open a weekly review", hint: "A look across the week." },
  monthly: { label: "When you open a monthly review", hint: "A wider look at the month." },
};

export const TALK_TO_LABEL: Record<TalkToWho, string> = {
  manager: "your manager",
  mentor: "a mentor",
  peer: "a colleague",
  hr: "HR or your people team",
  professional: "a professional, such as a GP or counsellor",
};

export const CHECKIN_LABEL: Record<CheckinOutcome, string> = {
  did: "Did it",
  partly: "Partly",
  didnt: "Didn't",
  unclear: "Not sure",
};

export const VERDICT_LABEL: Record<ExperimentVerdict, string> = {
  keep: "Keep going",
  adjust: "Adjust it",
  drop: "Let it go",
  done: "Done",
  too_early: "Too early to tell",
};

export const OUTCOME_LABEL: Record<ExperimentOutcome, string> = {
  became_habit: "Became a habit",
  helped: "Helped",
  no_effect: "No clear effect",
  abandoned: "Set aside",
  ongoing: "Still going",
};

/** "$0.42" from US cents. */
export function formatCents(cents: number): string {
  return `$${(Math.max(0, cents) / 100).toFixed(2)}`;
}
