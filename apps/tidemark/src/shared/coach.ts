/**
 * Structured outputs of the AI coach (docs/tidemark/ai-coaching.md §6.2).
 *
 * These are what the model returns, after server-side validation and
 * normalisation (§6.4), and what the UI renders. All strings are plain text:
 * render them as text, never as HTML or markdown.
 */

export type SafetyLevel = "none" | "strain" | "crisis";

export interface Safety {
  level: SafetyLevel;
  /** ≤ 240; null when level is "none". */
  note: string | null;
}

export type TalkToWho = "manager" | "mentor" | "peer" | "hr" | "professional";

export interface TalkTo {
  who: TalkToWho;
  /** ≤ 200 */
  why: string;
  /** 1–3 items, each ≤ 140 */
  talkingPoints: string[];
  /** ≤ 160 */
  opener: string | null;
  /** snake_case, ≤ 40 */
  themeKey: string | null;
}

export interface ExperimentDraft {
  /** ≤ 60 */
  title: string;
  /** ≤ 160, "When X, I will Y" */
  plan: string;
  /** ≤ 140 */
  why: string;
}

export type ThemeKind = "blocker" | "workload" | "conflict" | "habit" | "skill" | "strength";
export type WithinControl = "yes" | "partly" | "no";

export interface MorningNote {
  intention:
    | (ExperimentDraft & { source: "sharpened" | "already_concrete" | "carried_forward" })
    | null;
  linkToExperimentId: string | null;
  /** ≤ 200 (≤ 320 at crisis) */
  nudge: string | null;
  safety: Safety;
}

export type CheckinOutcome = "did" | "partly" | "didnt" | "unclear";

export interface EveningNote {
  /** ≤ 320 */
  reflection: string;
  pattern: { text: string; themeKey: string; evidenceDates: string[] } | null;
  /** ≤ 160 */
  question: string | null;
  /** 0–2 */
  experimentCheckins: { experimentId: string; outcome: CheckinOutcome; evidence: string }[];
  experiment: (ExperimentDraft & { reviewAfterDays: 3 | 5 | 10 }) | null;
  talkTo: TalkTo | null;
  safety: Safety;
}

export type ExperimentVerdict = "keep" | "adjust" | "drop" | "done" | "too_early";

export interface WeeklySynthesis {
  headline: string;
  wins: string[];
  patterns: {
    text: string;
    themeKey: string;
    kind: ThemeKind;
    withinControl: WithinControl;
    evidenceDates: string[];
  }[];
  experimentReviews: {
    experimentId: string;
    verdict: ExperimentVerdict;
    note: string;
    adjustedPlan: string | null;
  }[];
  focus: ExperimentDraft | null;
  question: string | null;
  talkTo: TalkTo | null;
  safety: Safety;
  /** Not rendered directly; merged into the theme ledger. */
  themes: {
    key: string;
    label: string;
    kind: ThemeKind;
    withinControl: WithinControl;
    seenOnDates: string[];
  }[];
  /** ≤ 900, shown under "What the coach remembers". */
  memory: string;
}

export type ExperimentOutcome = "became_habit" | "helped" | "no_effect" | "abandoned" | "ongoing";

export interface MonthlySynthesis {
  headline: string;
  arc: string;
  strengths: string[];
  patterns: {
    text: string;
    themeKey: string;
    kind: ThemeKind;
    withinControl: WithinControl;
    trend: "new" | "recurring" | "easing" | "resolved";
  }[];
  experimentOutcomes: { experimentId: string; outcome: ExperimentOutcome; note: string }[];
  nextMonth: { theme: string; firstStep: string } | null;
  question: string | null;
  talkTo: TalkTo | null;
  safety: Safety;
  memory: string;
}

/** A coach note's body, discriminated by touchpoint. */
export type CoachOutput =
  | { touchpoint: "morning"; data: MorningNote }
  | { touchpoint: "evening"; data: EveningNote }
  | { touchpoint: "weekly"; data: WeeklySynthesis }
  | { touchpoint: "monthly"; data: MonthlySynthesis };

/** Normalised provider failures (§7.5). The UI maps these to copy. */
export const COACH_ERROR_KINDS = [
  "not_configured",
  "disabled",
  "invalid_key",
  "no_access",
  "no_credit",
  "rate_limited",
  "spend_cap",
  "provider_down",
  "model_missing",
  "bad_request",
  "timeout",
  "malformed",
  "refused",
  "ceiling_reached",
  "excluded",
] as const;
export type CoachErrorKind = (typeof COACH_ERROR_KINDS)[number];
