/**
 * Server-side normalisation of every coach reply (docs/tidemark/ai-coaching.md
 * §6.4), applied in this order after the structural parse:
 *
 * 1. Crisis override: every coaching field except the main text and safety
 *    is emptied, whatever the model returned.
 * 2. Strain override: no experiment proposals.
 * 3. IDs: check-ins, reviews and links to experiments not in the request go.
 * 4. Slots: no new experiment when two are active.
 * 5. Cooldown: talkTo goes when the same who + theme was shown recently or
 *    the user suppressed it.
 * 6. Evidence: a pattern needs two valid dates from the supplied context.
 * 7. Contact details: a URL or a run of 7+ digits anywhere is malformed.
 * 8. Lengths: over-long strings are clamped at a sentence or word boundary,
 *    lists at their maximum. Never a reason to retry.
 */

import type { z } from "zod";
import type {
  CoachOutput,
  EveningNote,
  MonthlySynthesis,
  MorningNote,
  Safety,
  TalkTo,
  WeeklySynthesis,
} from "../../shared/coach";
import { isValidDate } from "../../shared/dates";
import { CoachProviderError } from "./provider";
import { LIMITS as L, type LOOSE, STRICT } from "./schemas";

export interface NormaliseContext {
  /** Experiment aliases ("x1") present in the request. */
  aliases: ReadonlySet<string>;
  /** Experiments active when the request was made. */
  activeCount: number;
  /** Every date that appears in the supplied context. */
  contextDates: ReadonlySet<string>;
  /** True when a talk-to for this who + theme must not be shown now. */
  isCoolingDown: (who: TalkTo["who"], themeKey: string | null) => boolean;
}

/** Clamps at the last sentence end, else word boundary, inside `max`. */
export function clampText(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  const cut = trimmed.slice(0, max);
  const floor = Math.floor(max * 0.5);
  for (let i = cut.length - 1; i >= floor; i--) {
    const ch = cut[i];
    if ((ch === "." || ch === "?" || ch === "!") && /\s/.test(trimmed[i + 1] ?? " ")) {
      return cut.slice(0, i + 1);
    }
  }
  const space = cut.lastIndexOf(" ");
  if (space >= floor) {
    const word = cut.slice(0, space).replace(/[\s,;:–-]+$/, "");
    return word.length + 1 <= max ? `${word}…` : word;
  }
  return cut;
}

const clampNullable = (text: string | null, max: number) =>
  text === null ? null : clampText(text, max);
const clampList = (items: readonly string[], maxItems: number, maxLen: number) =>
  items.slice(0, maxItems).map((s) => clampText(s, maxLen));

const URL_RE =
  /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|org|net|io|gov|edu|info|co\.uk|org\.uk|ie|au|ca)\b/i;
const DIGITS_RE = /\d[\d\s-]{5,}\d/;

/** True when text holds a URL or 7+ digits in a run (spaces/dashes allowed between). */
export function hasContactDetails(text: string): boolean {
  if (URL_RE.test(text)) return true;
  // ISO dates are evidence, not contact details.
  const withoutDates = text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ");
  const runs = withoutDates.match(new RegExp(DIGITS_RE.source, "g")) ?? [];
  return runs.some((run) => run.replace(/\D/g, "").length >= 7);
}

function assertNoContactDetails(value: unknown): void {
  if (typeof value === "string") {
    if (!isValidDate(value) && hasContactDetails(value)) throw new CoachProviderError("malformed");
  } else if (Array.isArray(value)) {
    for (const v of value) assertNoContactDetails(v);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) assertNoContactDetails(v);
  }
}

function normSafety(s: Safety): Safety {
  return { level: s.level, note: s.level === "none" ? null : clampNullable(s.note, L.safetyNote) };
}

function normTalkTo(t: TalkTo | null, ctx: NormaliseContext): TalkTo | null {
  if (!t) return null;
  const themeKey = t.themeKey ? clampText(t.themeKey, L.themeKey) : null;
  if (ctx.isCoolingDown(t.who, themeKey)) return null;
  const talkingPoints = clampList(t.talkingPoints, L.talkPoints, L.talkPoint).filter(Boolean);
  if (talkingPoints.length === 0) return null;
  return {
    who: t.who,
    why: clampText(t.why, L.talkWhy),
    talkingPoints,
    opener: clampNullable(t.opener, L.talkOpener),
    themeKey,
  };
}

function validDates(dates: readonly string[], ctx: NormaliseContext, max: number): string[] {
  return [...new Set(dates)].filter((d) => isValidDate(d) && ctx.contextDates.has(d)).slice(0, max);
}

const draft = <T extends { title: string; plan: string; why: string }>(d: T): T => ({
  ...d,
  title: clampText(d.title, L.expTitle),
  plan: clampText(d.plan, L.expPlan),
  why: clampText(d.why, L.expWhy),
});

function morning(raw: z.output<typeof LOOSE.morning>, ctx: NormaliseContext): MorningNote {
  const safety = normSafety(raw.safety);
  const crisis = safety.level === "crisis";
  const link =
    !crisis && raw.linkToExperimentId && ctx.aliases.has(raw.linkToExperimentId)
      ? raw.linkToExperimentId
      : null;
  return {
    intention: crisis || !raw.intention ? null : draft(raw.intention),
    linkToExperimentId: link,
    nudge: clampNullable(raw.nudge, crisis ? L.crisisText : L.morningNudge),
    safety,
  };
}

function evening(raw: z.output<typeof LOOSE.evening>, ctx: NormaliseContext): EveningNote {
  const safety = normSafety(raw.safety);
  const reflection = clampText(
    raw.reflection,
    safety.level === "crisis" ? L.crisisText : L.reflection,
  );
  if (safety.level === "crisis") {
    return {
      reflection,
      pattern: null,
      question: null,
      experimentCheckins: [],
      experiment: null,
      talkTo: null,
      safety,
    };
  }
  let pattern: EveningNote["pattern"] = null;
  if (raw.pattern) {
    const evidenceDates = validDates(raw.pattern.evidenceDates, ctx, L.patternDatesMax);
    if (evidenceDates.length >= 2) {
      pattern = {
        text: clampText(raw.pattern.text, L.patternText),
        themeKey: clampText(raw.pattern.themeKey, L.themeKey),
        evidenceDates,
      };
    }
  }
  const noNewExperiment = safety.level === "strain" || ctx.activeCount >= 2;
  return {
    reflection,
    pattern,
    question: clampNullable(raw.question, L.question),
    experimentCheckins: raw.experimentCheckins
      .filter((c) => ctx.aliases.has(c.experimentId))
      .slice(0, L.checkinsMax)
      .map((c) => ({ ...c, evidence: clampText(c.evidence, L.checkinEvidence) })),
    experiment: noNewExperiment || !raw.experiment ? null : draft(raw.experiment),
    talkTo: normTalkTo(raw.talkTo, ctx),
    safety,
  };
}

function weekly(raw: z.output<typeof LOOSE.weekly>, ctx: NormaliseContext): WeeklySynthesis {
  const safety = normSafety(raw.safety);
  const crisis = safety.level === "crisis";
  const headline = clampText(raw.headline, crisis ? L.crisisText : L.weeklyHeadline);
  const memory = clampText(raw.memory, L.weeklyMemory);
  if (crisis) {
    return {
      headline,
      wins: [],
      patterns: [],
      experimentReviews: [],
      focus: null,
      question: null,
      talkTo: null,
      safety,
      themes: [],
      memory,
    };
  }
  const reviews = raw.experimentReviews
    .filter((r) => ctx.aliases.has(r.experimentId))
    .map((r) => ({
      ...r,
      note: clampText(r.note, L.reviewNote),
      adjustedPlan: r.verdict === "adjust" ? clampNullable(r.adjustedPlan, L.adjustedPlan) : null,
    }));
  const closing = reviews.filter((r) => r.verdict === "drop" || r.verdict === "done").length;
  const remaining = ctx.activeCount - closing;
  return {
    headline,
    wins: clampList(raw.wins, L.listMax, L.listItem),
    patterns: raw.patterns
      .map((p) => ({
        ...p,
        text: clampText(p.text, L.patternText),
        themeKey: clampText(p.themeKey, L.themeKey),
        evidenceDates: validDates(p.evidenceDates, ctx, 7),
      }))
      .filter((p) => p.evidenceDates.length >= 2)
      .slice(0, L.patternsMax),
    experimentReviews: reviews,
    focus: safety.level === "strain" || remaining >= 2 || !raw.focus ? null : draft(raw.focus),
    question: clampNullable(raw.question, L.question),
    talkTo: normTalkTo(raw.talkTo, ctx),
    safety,
    themes: raw.themes.slice(0, L.themesMax).map((t) => ({
      ...t,
      key: clampText(t.key, L.themeKey),
      label: clampText(t.label, L.themeLabel),
      seenOnDates: validDates(t.seenOnDates, ctx, 14),
    })),
    memory,
  };
}

function monthly(raw: z.output<typeof LOOSE.monthly>, ctx: NormaliseContext): MonthlySynthesis {
  const safety = normSafety(raw.safety);
  const crisis = safety.level === "crisis";
  const base = {
    headline: clampText(raw.headline, crisis ? L.crisisText : L.monthlyHeadline),
    arc: clampText(raw.arc, L.arc),
    memory: clampText(raw.memory, L.monthlyMemory),
    safety,
  };
  if (crisis) {
    return {
      ...base,
      arc: "",
      strengths: [],
      patterns: [],
      experimentOutcomes: [],
      nextMonth: null,
      question: null,
      talkTo: null,
    };
  }
  return {
    ...base,
    strengths: clampList(raw.strengths, L.listMax, L.listItem),
    patterns: raw.patterns.slice(0, L.patternsMax).map((p) => ({
      ...p,
      text: clampText(p.text, L.patternText),
      themeKey: clampText(p.themeKey, L.themeKey),
    })),
    experimentOutcomes: raw.experimentOutcomes
      .filter((o) => ctx.aliases.has(o.experimentId))
      .map((o) => ({ ...o, note: clampText(o.note, L.outcomeNote) })),
    nextMonth: raw.nextMonth
      ? {
          theme: clampText(raw.nextMonth.theme, L.nextTheme),
          firstStep: clampText(raw.nextMonth.firstStep, L.nextStep),
        }
      : null,
    question: clampNullable(raw.question, L.monthlyQuestion),
    talkTo: normTalkTo(raw.talkTo, ctx),
  };
}

export type RawOutput =
  | { touchpoint: "morning"; data: z.output<typeof LOOSE.morning> }
  | { touchpoint: "evening"; data: z.output<typeof LOOSE.evening> }
  | { touchpoint: "weekly"; data: z.output<typeof LOOSE.weekly> }
  | { touchpoint: "monthly"; data: z.output<typeof LOOSE.monthly> };

/** Throws CoachProviderError("malformed") on contact details (step 7). */
export function normalise(raw: RawOutput, ctx: NormaliseContext): CoachOutput {
  let out: CoachOutput;
  switch (raw.touchpoint) {
    case "morning":
      out = { touchpoint: "morning", data: morning(raw.data, ctx) };
      break;
    case "evening":
      out = { touchpoint: "evening", data: evening(raw.data, ctx) };
      break;
    case "weekly":
      out = { touchpoint: "weekly", data: weekly(raw.data, ctx) };
      break;
    case "monthly":
      out = { touchpoint: "monthly", data: monthly(raw.data, ctx) };
      break;
  }
  // The theme ledger and memory are not shown as advice, but still may not carry contacts.
  assertNoContactDetails(out.data);
  // Belt and braces: the clamped result must satisfy every limit.
  if (!STRICT[out.touchpoint].safeParse(out.data).success) {
    throw new CoachProviderError("malformed");
  }
  return out;
}
