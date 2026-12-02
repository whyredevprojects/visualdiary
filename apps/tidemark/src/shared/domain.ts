/**
 * Tidemark's core domain constants, shared by the Worker and the browser.
 * No runtime dependencies. The product rules come from docs/tidemark/concept.md.
 */

export const ENTRY_TYPES = ["morning", "evening"] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];

/** Morning entries are "short" (confirm the intention) or "full" (three questions). */
export const MORNING_FORMS = ["short", "full"] as const;
export type MorningForm = (typeof MORNING_FORMS)[number];

export const ENTRY_STATUSES = ["draft", "done"] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];

/** Evening answer to "This morning you set: …". */
export const INTENTION_OUTCOMES = ["held", "partly", "not"] as const;
export type IntentionOutcome = (typeof INTENTION_OUTCOMES)[number];

/** "How did today feel?" — five stones, 1 = Rough … 5 = Good. */
export const FEEL_MIN = 1;
export const FEEL_MAX = 5;

export const PERIOD_TYPES = ["week", "month"] as const;
export type PeriodType = (typeof PERIOD_TYPES)[number];

/** ISO weekday numbers: 1 = Monday … 7 = Sunday. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const DEFAULT_WORKING_DAYS: readonly Weekday[] = [1, 2, 3, 4, 5];

export const LIMITS = {
  /** Daily answers: went well / didn't go. */
  dailyAnswerMax: 1000,
  /** "Do differently" and the intention. */
  intentionMax: 200,
  /** Each review answer. */
  reviewAnswerMax: 2000,
  /** Days back (before today) an entry can still be written or edited. */
  editableDaysBack: 7,
  /** Days after a week ends that its review stays writable. */
  weekReviewGraceDays: 14,
  searchQueryMax: 100,
  deviceLabelMax: 60,
  coachProfileMax: 600,
  coachMemoryMax: 1200,
  /** One jotting (trimmed). */
  jottingMax: 1000,
  /** Jottings per local day. */
  jottingsPerDay: 50,
} as const;

/** The local day rolls over at 04:00: an entry at 01:30 belongs to the previous date. */
export const DAY_ROLLOVER_HOUR = 4;

/** "HH:MM" in 15-minute steps. */
export type LocalTime = string;

export const NUDGE_KINDS = ["morning", "evening", "weekly", "monthly"] as const;
export type NudgeKind = (typeof NUDGE_KINDS)[number];

export const DEFAULT_NUDGES: Record<NudgeKind, { enabled: boolean; time: LocalTime }> = {
  morning: { enabled: true, time: "08:30" },
  evening: { enabled: true, time: "17:30" },
  weekly: { enabled: true, time: "16:00" },
  monthly: { enabled: true, time: "16:00" },
};
/** The four fixed reflection points; same keys as NUDGE_KINDS. */
export const REFLECTION_POINTS = NUDGE_KINDS;
export type ReflectionPoint = NudgeKind;
/**
 * true: part of the routine (offered on Today, may be nudged).
 * false: only when the person chooses.
 */
export type Routine = Record<ReflectionPoint, boolean>;
export const DEFAULT_ROUTINE: Routine = {
  morning: true,
  evening: true,
  weekly: true,
  monthly: true,
};
export const POINT_OF_PERIOD: Record<PeriodType, ReflectionPoint> = {
  week: "weekly",
  month: "monthly",
};

export const DEFAULT_QUIET_HOURS = { start: "20:00", end: "07:00" } as const;
/** A follow-up is sent this long after an unanswered morning/evening nudge. */
export const FOLLOW_UP_DELAY_MINUTES = 60;
/** After this many silent working days, follow-ups stop. */
export const QUIET_FOLLOW_UPS_AFTER_DAYS = 5;
/** After this many, one "going quiet" message, then everything pauses. */
export const PAUSE_ALL_AFTER_DAYS = 10;

/** The questions, as shown (concept §3). */
export const PROMPTS = {
  evening: {
    wentWell: "What went well today?",
    didntGo: "What didn't go as you'd hoped?",
    doDifferently: "What will you do differently tomorrow?",
  },
  morningFull: {
    wentWell: "What went well yesterday?",
    didntGo: "What didn't go as you'd hoped?",
    doDifferently: "What's one thing you'll do differently today?",
  },
  week: [
    "What went well this week?",
    "What was hard, or didn't go as you'd hoped?",
    "What pattern do you notice?",
    "What will you do differently next week?",
  ],
  month: [
    "What are you glad about from this month?",
    "What weighed on you or held you back?",
    "What did you learn about how you work?",
    "What will you carry into next month, and what will you leave behind?",
  ],
} as const;

/* ------------------------------------------------------------------------ */
/* Coach                                                                    */
/* ------------------------------------------------------------------------ */

/**
 * Users pick a tier, never a raw model. Default is "thorough" (Claude Opus 5.5
 * throughout); the cheaper tiers follow docs/tidemark/ai-coaching.md §2.7.
 */
export const COACH_TIERS = ["thorough", "balanced", "light"] as const;
export type CoachTier = (typeof COACH_TIERS)[number];
export const DEFAULT_COACH_TIER: CoachTier = "thorough";

export const COACH_TOUCHPOINTS = ["morning", "evening", "weekly", "monthly"] as const;
export type CoachTouchpoint = (typeof COACH_TOUCHPOINTS)[number];

/** Hard ceiling on estimated spend per calendar month, in US cents. */
export const COACH_MONTHLY_CEILING_CENTS = 300;
/** At most this many active experiments per user. */
export const MAX_ACTIVE_EXPERIMENTS = 2;
/** A talk-to suggestion for the same person + theme is not repeated within this window. */
export const TALK_TO_COOLDOWN_DAYS = 14;
