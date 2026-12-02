/**
 * The shape of a daily entry's write flow (concept §3): which questions are
 * asked, in which order, and what counts as a saveable draft. Pure.
 */

import type { EntryDto, IntentionDto } from "../../shared/api";
import {
  type EntryType,
  type IntentionOutcome,
  LIMITS,
  type MorningForm,
  PROMPTS,
  type Routine,
} from "../../shared/domain";

export interface EntryDraft {
  form: MorningForm | null;
  wentWell: string;
  didntGo: string;
  doDifferently: string;
  intentionOutcome: IntentionOutcome | null;
  feel: number | null;
  private: boolean;
}

export type TextField = "wentWell" | "didntGo" | "doDifferently";

export type Step =
  | { kind: "text"; field: TextField; prompt: string; max: number }
  | { kind: "intentionCheck"; intention: string; lead: string }
  | { kind: "feel"; prompt: string };

export const FEEL_PROMPT = "How did today feel?";

export const OUTCOME_LABELS: Record<IntentionOutcome, string> = {
  held: "Held to it",
  partly: "Partly",
  not: "Not today",
};

export const emptyDraft = (form: MorningForm | null = null): EntryDraft => ({
  form,
  wentWell: "",
  didntGo: "",
  doDifferently: "",
  intentionOutcome: null,
  feel: null,
  private: false,
});

export function draftFromEntry(entry: EntryDto): EntryDraft {
  return {
    form: entry.form,
    wentWell: entry.wentWell,
    didntGo: entry.didntGo,
    doDifferently: entry.doDifferently,
    intentionOutcome: entry.intentionOutcome,
    feel: entry.feel,
    private: entry.private,
  };
}

/** Which morning form applies: short when the last working day has an evening entry. */
export function morningForm(lastEvening: EntryDto | null, existing: EntryDto | null): MorningForm {
  if (existing?.form) return existing.form;
  return lastEvening && lastEvening.doDifferently.trim() !== "" ? "short" : "full";
}

/** Replaces "yesterday" in the morning prompt with "on Friday" etc. */
function morningPrompt(text: string, lastDayPhrase: string): string {
  return lastDayPhrase === "yesterday" ? text : text.replace("yesterday", lastDayPhrase);
}

/** Lead line for the evening intention check. */
export function intentionLead(intention: IntentionDto): string {
  return intention.source === "morning" ? "This morning you set:" : "Last night you wanted to:";
}

/**
 * The steps of a full (one-question-per-screen) flow. The morning short form
 * is a single screen and has no steps.
 */
export function buildSteps(
  type: EntryType,
  options: { intention: IntentionDto | null; lastDayPhrase: string },
): Step[] {
  if (type === "morning") {
    const p = PROMPTS.morningFull;
    return [
      {
        kind: "text",
        field: "wentWell",
        prompt: morningPrompt(p.wentWell, options.lastDayPhrase),
        max: LIMITS.dailyAnswerMax,
      },
      { kind: "text", field: "didntGo", prompt: p.didntGo, max: LIMITS.dailyAnswerMax },
      { kind: "text", field: "doDifferently", prompt: p.doDifferently, max: LIMITS.intentionMax },
    ];
  }
  const p = PROMPTS.evening;
  const steps: Step[] = [
    { kind: "text", field: "wentWell", prompt: p.wentWell, max: LIMITS.dailyAnswerMax },
    { kind: "text", field: "didntGo", prompt: p.didntGo, max: LIMITS.dailyAnswerMax },
    { kind: "text", field: "doDifferently", prompt: p.doDifferently, max: LIMITS.intentionMax },
  ];
  // The check is only about an intention set for this day by the user.
  if (options.intention && options.intention.text.trim() !== "") {
    steps.push({
      kind: "intentionCheck",
      intention: options.intention.text,
      lead: intentionLead(options.intention),
    });
  }
  steps.push({ kind: "feel", prompt: FEEL_PROMPT });
  return steps;
}

/** "An entry saves when at least one text field is non-empty." */
export function hasText(draft: EntryDraft): boolean {
  return (
    draft.wentWell.trim() !== "" || draft.didntGo.trim() !== "" || draft.doDifferently.trim() !== ""
  );
}

export function sameDraft(a: EntryDraft, b: EntryDraft): boolean {
  return (
    a.form === b.form &&
    a.wentWell === b.wentWell &&
    a.didntGo === b.didntGo &&
    a.doDifferently === b.doDifferently &&
    a.intentionOutcome === b.intentionOutcome &&
    a.feel === b.feel &&
    a.private === b.private
  );
}

/** Show the character counter only within the last 100 characters. */
export function showCounter(length: number, max: number): boolean {
  return length >= max - 100;
}

/** Clamp a step index into range. */
export function clampStep(index: number, steps: readonly unknown[]): number {
  return Math.max(0, Math.min(index, steps.length - 1));
}

/**
 * The one calm line on the completion screen (concept §7), also used for the
 * done lines on Today. It only looks ahead to what is part of the routine:
 * no "See you this evening." when the evening is optional, and no mention of
 * the weekly review when that is optional.
 */
export function completionLine(
  type: EntryType,
  options: {
    weekReviewOpen: boolean;
    isLastWorkingDayOfWeek: boolean;
    routine: Pick<Routine, "evening" | "weekly">;
  },
): string {
  const review = options.routine.weekly && options.weekReviewOpen && options.isLastWorkingDayOfWeek;
  if (type === "morning") {
    // The morning is only the day's last entry when the evening is optional.
    if (options.routine.evening) return "Intention set. See you this evening.";
    return review ? "Intention set. The review is open when you want it." : "Intention set.";
  }
  if (review) return "That's the week's last entry. The review is open when you want it.";
  return "That's today. Rest well.";
}

/** Labels for the five stones: accessible names and the visible end labels. */
export function stoneLabel(value: number): string {
  if (value === 1) return "1 of 5, Rough";
  if (value === 5) return "5 of 5, Good";
  return `${value} of 5`;
}

/** "Ask Sam." → "Ask Sam" so a quoted intention can end a sentence cleanly. */
export function withoutEndPunctuation(text: string): string {
  return text.trim().replace(/[.!?…]+$/u, "");
}
