/**
 * Output schemas (docs/tidemark/ai-coaching.md §6). One definition, two
 * variants:
 * - loose: structure only. Parses the provider's reply; over-long text is
 *   clamped afterwards rather than rejected (§6.4 step 8).
 * - strict: with every length and count limit. Its JSON Schema is what we
 *   send (the SDK turns the limits into descriptions, which the model reads
 *   as hints), and it re-validates the normalised result.
 *
 * Every property is required; optional values are nullable (§6.1).
 */

import { z } from "zod";
import type { CoachTouchpoint } from "../../shared/domain";

const THEME_KINDS = ["blocker", "workload", "conflict", "habit", "skill", "strength"] as const;
const WITHIN = ["yes", "partly", "no"] as const;
const WHO = ["manager", "mentor", "peer", "hr", "professional"] as const;

export const LIMITS = {
  safetyNote: 240,
  talkWhy: 200,
  talkPoint: 140,
  talkPoints: 3,
  talkOpener: 160,
  themeKey: 40,
  expTitle: 60,
  expPlan: 160,
  expWhy: 140,
  crisisText: 320,
  morningNudge: 200,
  reflection: 320,
  patternText: 200,
  patternDatesMax: 4,
  question: 160,
  checkinEvidence: 120,
  checkinsMax: 2,
  weeklyHeadline: 120,
  listItem: 140,
  listMax: 3,
  patternsMax: 3,
  reviewNote: 160,
  adjustedPlan: 160,
  themesMax: 6,
  themeLabel: 60,
  weeklyMemory: 900,
  monthlyHeadline: 140,
  arc: 500,
  outcomeNote: 140,
  nextTheme: 80,
  nextStep: 160,
  monthlyQuestion: 180,
  monthlyMemory: 1200,
} as const;

function build(strict: boolean) {
  const str = (max: number) => (strict ? z.string().max(max) : z.string());
  const arr = <T extends z.ZodType>(item: T, max: number, min = 0) =>
    strict ? z.array(item).min(min).max(max) : z.array(item);

  const safety = z.object({
    level: z.enum(["none", "strain", "crisis"]),
    note: str(LIMITS.safetyNote).nullable(),
  });
  const talkTo = z.object({
    who: z.enum(WHO),
    why: str(LIMITS.talkWhy),
    talkingPoints: arr(str(LIMITS.talkPoint), LIMITS.talkPoints, 1),
    opener: str(LIMITS.talkOpener).nullable(),
    themeKey: str(LIMITS.themeKey).nullable(),
  });
  const draft = {
    title: str(LIMITS.expTitle),
    plan: str(LIMITS.expPlan),
    why: str(LIMITS.expWhy),
  };

  const morning = z.object({
    intention: z
      .object({
        ...draft,
        source: z.enum(["sharpened", "already_concrete", "carried_forward"]),
      })
      .nullable(),
    linkToExperimentId: z.string().nullable(),
    // Up to 320 at crisis; the normaliser applies the tighter limit otherwise.
    nudge: str(LIMITS.crisisText).nullable(),
    safety,
  });

  const evening = z.object({
    reflection: str(LIMITS.crisisText),
    pattern: z
      .object({
        text: str(LIMITS.patternText),
        themeKey: str(LIMITS.themeKey),
        evidenceDates: arr(z.string(), LIMITS.patternDatesMax, 2),
      })
      .nullable(),
    question: str(LIMITS.question).nullable(),
    experimentCheckins: arr(
      z.object({
        experimentId: z.string(),
        outcome: z.enum(["did", "partly", "didnt", "unclear"]),
        evidence: str(LIMITS.checkinEvidence),
      }),
      LIMITS.checkinsMax,
    ),
    experiment: z
      .object({ ...draft, reviewAfterDays: z.union([z.literal(3), z.literal(5), z.literal(10)]) })
      .nullable(),
    talkTo: talkTo.nullable(),
    safety,
  });

  const weekly = z.object({
    headline: str(LIMITS.crisisText),
    wins: arr(str(LIMITS.listItem), LIMITS.listMax),
    patterns: arr(
      z.object({
        text: str(LIMITS.patternText),
        themeKey: str(LIMITS.themeKey),
        kind: z.enum(THEME_KINDS),
        withinControl: z.enum(WITHIN),
        evidenceDates: arr(z.string(), 7, 2),
      }),
      LIMITS.patternsMax,
    ),
    experimentReviews: z.array(
      z.object({
        experimentId: z.string(),
        verdict: z.enum(["keep", "adjust", "drop", "done", "too_early"]),
        note: str(LIMITS.reviewNote),
        adjustedPlan: str(LIMITS.adjustedPlan).nullable(),
      }),
    ),
    focus: z.object(draft).nullable(),
    question: str(LIMITS.question).nullable(),
    talkTo: talkTo.nullable(),
    safety,
    themes: arr(
      z.object({
        key: str(LIMITS.themeKey),
        label: str(LIMITS.themeLabel),
        kind: z.enum(THEME_KINDS),
        withinControl: z.enum(WITHIN),
        seenOnDates: z.array(z.string()),
      }),
      LIMITS.themesMax,
    ),
    memory: str(LIMITS.weeklyMemory),
  });

  const monthly = z.object({
    headline: str(LIMITS.crisisText),
    arc: str(LIMITS.arc),
    strengths: arr(str(LIMITS.listItem), LIMITS.listMax),
    patterns: arr(
      z.object({
        text: str(LIMITS.patternText),
        themeKey: str(LIMITS.themeKey),
        kind: z.enum(THEME_KINDS),
        withinControl: z.enum(WITHIN),
        trend: z.enum(["new", "recurring", "easing", "resolved"]),
      }),
      LIMITS.patternsMax,
    ),
    experimentOutcomes: z.array(
      z.object({
        experimentId: z.string(),
        outcome: z.enum(["became_habit", "helped", "no_effect", "abandoned", "ongoing"]),
        note: str(LIMITS.outcomeNote),
      }),
    ),
    nextMonth: z
      .object({ theme: str(LIMITS.nextTheme), firstStep: str(LIMITS.nextStep) })
      .nullable(),
    question: str(LIMITS.monthlyQuestion).nullable(),
    talkTo: talkTo.nullable(),
    safety,
    memory: str(LIMITS.monthlyMemory),
  });

  return { morning, evening, weekly, monthly };
}

export const LOOSE = build(false);
export const STRICT = build(true);

export type SchemaFor<T extends CoachTouchpoint> = (typeof LOOSE)[T];
