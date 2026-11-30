/**
 * The HTTP contract between the Worker and the browser app.
 *
 * Every endpoint is under /api. Bodies are JSON. Errors use ApiErrorBody
 * with an HTTP status; validation errors are 400 with `fields`.
 * Request bodies are validated with the zod schemas in ./schemas.ts.
 *
 * Dates are local calendar dates "YYYY-MM-DD" in the user's stored time
 * zone, with the day rolling over at 04:00 (domain.ts DAY_ROLLOVER_HOUR).
 * Week keys are ISO weeks "2026-W49"; month keys "2026-11".
 * Timestamps are milliseconds since the epoch.
 *
 * Endpoints
 * ---------
 * GET    /config                         PublicConfigDto            (public)
 * *      /auth/*                         better-auth (shared account system)
 * GET    /me                             MeDto
 * PATCH  /settings                       SettingsDto   ← UpdateSettingsInput
 * POST   /settings/onboarded             SettingsDto   (marks onboarding done)
 * GET    /today                          TodayDto
 * GET    /entries?from=&to=              EntryDto[]    (inclusive, max 400 days)
 * GET    /entries/search?q=              EntryDto[]    (newest first, max 50)
 * GET    /days/:date                     DayDto
 * PUT    /days/:date/:type               EntryDto      ← SaveEntryInput (upsert)
 * DELETE /days/:date/:type               204
 * GET    /reviews?type=week|month        ReviewSummaryDto[] (newest first)
 * GET    /reviews/:type/:key             ReviewDetailDto
 * PUT    /reviews/:type/:key             ReviewDto     ← SaveReviewInput (upsert)
 * GET    /jottings?from=&to=             JottingDto[]  (inclusive, max 400 days, oldest first)
 * PUT    /jottings/:id                   JottingSavedDto ← CreateJottingInput (create-if-absent:
 *                                         201 new, 200 existing and unchanged; 409 jotting_id_taken
 *                                         when another user owns the id)
 * PATCH  /jottings/:id                   JottingSavedDto ← UpdateJottingInput
 * DELETE /jottings/:id                   204
 * GET    /search?q=                      SearchResultDto[] (entries + jottings, newest first, max 50)
 * GET    /insights                       InsightsDto
 * GET    /push/subscriptions             PushDeviceDto[]
 * POST   /push/subscriptions             PushDeviceDto ← PushSubscribeInput (upsert by endpoint)
 * DELETE /push/subscriptions             204           ← { endpoint }
 * POST   /push/test                      { sent: number }
 * GET    /coach                          CoachStateDto
 * PUT    /coach/key                      CoachStateDto ← SetCoachKeyInput (validates the key first)
 * DELETE /coach/key                      CoachStateDto
 * PATCH  /coach/settings                 CoachStateDto ← UpdateCoachSettingsInput
 * POST   /coach/notes                    CoachNoteDto  ← RequestCoachNoteInput (generate or return existing;
 *                                         204 when the input is too thin to call the model, §2.1;
 *                                         `trigger: "auto"` is refused with the pause kind, without a
 *                                         provider call, while paused for no_credit/spend_cap, §7.5)
 * GET    /coach/notes?date=|period=      CoachNoteDto[] (for a day, or "week:2026-W49" / "month:2026-11")
 * DELETE /coach/notes/:id                204
 * GET    /coach/notes/:id/sent           CoachSentDto  ("What was sent")
 * GET    /coach/experiments              ExperimentDto[]
 * POST   /coach/experiments              ExperimentDto ← AcceptExperimentInput (accept a proposal)
 * PATCH  /coach/experiments/:id          ExperimentDto ← UpdateExperimentInput
 * POST   /coach/experiments/:id/checkins ExperimentDto ← CheckinInput (one per experiment per date)
 * POST   /coach/talk-to/:noteId          204           ← TalkToResponseInput
 * GET    /coach/memory                   CoachMemoryDto
 * PATCH  /coach/memory/:id               CoachMemoryItemDto ← { text }
 * DELETE /coach/memory/:id               204
 * DELETE /coach/data                     204           (all AI data, keeps entries + accepted experiments)
 * GET    /export?format=json|markdown    file download
 * DELETE /data                           204           (all Tidemark data; the account stays)
 */

import type {
  CheckinOutcome,
  CoachErrorKind,
  CoachOutput,
  ExperimentDraft,
  TalkToWho,
} from "./coach";
import type {
  CoachTier,
  CoachTouchpoint,
  EntryStatus,
  EntryType,
  IntentionOutcome,
  LocalTime,
  MorningForm,
  NudgeKind,
  PeriodType,
  Weekday,
} from "./domain";

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    fields?: Record<string, string>;
    /** Present on coach failures (code "coach_error"). */
    coachError?: CoachErrorKind;
    /**
     * Coach failures only: the person's text matched the deterministic
     * safety backstop (ai-coaching.md §4.3), so show the support card even
     * though the coach did not answer.
     */
    safetyBackstop?: boolean;
  };
}

export interface PublicConfigDto {
  turnstileSiteKey: string | null;
  /** Web Push application server key (base64url, uncompressed P-256 point); null if push is not configured. */
  vapidPublicKey: string | null;
}

export interface UserDto {
  id: string;
  email: string;
  name: string;
}

export interface NudgeSettingDto {
  enabled: boolean;
  time: LocalTime;
}

export interface SettingsDto {
  timeZone: string;
  workingDays: Weekday[];
  nudges: Record<NudgeKind, NudgeSettingDto>;
  followUpEnabled: boolean;
  quietHours: { start: LocalTime; end: LocalTime };
  /** Local date "YYYY-MM-DD" until which every nudge is paused (inclusive), or null. */
  pausedUntil: string | null;
  /** True after 10 silent working days; cleared when the user next opens the app. */
  autoPaused: boolean;
  onboardedAt: number | null;
  /** Whether Today shows the open weekly/monthly review card. */
  reviewsOnToday: Record<PeriodType, boolean>;
}

export interface MeDto {
  user: UserDto;
  settings: SettingsDto;
  coach: CoachStateDto;
}

export interface EntryDto {
  id: string;
  date: string;
  type: EntryType;
  /** Morning only. */
  form: MorningForm | null;
  wentWell: string;
  didntGo: string;
  /** Evening: "do differently tomorrow". Morning: today's intention. */
  doDifferently: string;
  /** Evening only. */
  intentionOutcome: IntentionOutcome | null;
  /** Evening only, 1–5. */
  feel: number | null;
  status: EntryStatus;
  /** Created after its day had ended ("written later"). */
  backfilled: boolean;
  /** Kept from the coach. */
  private: boolean;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

export interface JottingDto {
  id: string;
  /** The journal date it belongs to (fixed at creation). */
  date: string;
  /** "HH:MM" wall clock when it was jotted. */
  localTime: string;
  occurredAt: number;
  text: string;
  /** Kept from the coach. */
  private: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface JottingSavedDto {
  jotting: JottingDto;
  /** The text matched the deterministic safety backstop (shared/safety.ts). */
  safetyBackstop: boolean;
}

export type SearchResultDto =
  | { kind: "entry"; entry: EntryDto }
  | { kind: "jotting"; jotting: JottingDto };

export interface IntentionDto {
  text: string;
  /** Where today's intention came from. */
  source: "morning" | "previous_evening";
  /** The date of the entry it came from. */
  fromDate: string;
}

export interface OpenReviewDto {
  periodType: PeriodType;
  periodKey: string;
  status: EntryStatus | "missing";
}

export interface TodayDto {
  /** The user's current local date (after the 04:00 rollover). */
  date: string;
  isWorkingDay: boolean;
  /** Weekday name of the last working day before today, e.g. "Friday", or "yesterday". */
  lastWorkingDayLabel: string;
  lastWorkingDate: string;
  intention: IntentionDto | null;
  morning: EntryDto | null;
  evening: EntryDto | null;
  /** The last working day's evening, for the short morning form. */
  lastEvening: EntryDto | null;
  openReviews: OpenReviewDto[];
  /** True when the user has no entries at all yet. */
  firstRun: boolean;
  /** Today's jottings, oldest first. */
  jottings: JottingDto[];
}

export interface DayDto {
  date: string;
  editable: boolean;
  isWorkingDay: boolean;
  intention: IntentionDto | null;
  morning: EntryDto | null;
  evening: EntryDto | null;
  /** The previous working day's evening (for the morning short form). */
  lastEvening: EntryDto | null;
  /** The day's jottings, oldest first. */
  jottings: JottingDto[];
}

export interface ReviewDto {
  id: string;
  periodType: PeriodType;
  periodKey: string;
  /** Four answers, in PROMPTS order. */
  answers: [string, string, string, string];
  status: EntryStatus;
  private: boolean;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

export interface ReviewSummaryDto {
  periodType: PeriodType;
  periodKey: string;
  /** e.g. "24–30 Nov 2026" or "November 2026". */
  label: string;
  status: EntryStatus;
  firstLine: string;
  updatedAt: number;
}

export type ReviewWindowState = "not_open" | "open" | "closed";

export interface ReviewDetailDto {
  periodType: PeriodType;
  periodKey: string;
  label: string;
  /** Inclusive local date range of the period. */
  from: string;
  to: string;
  window: { state: ReviewWindowState; opensAt: number; closesAt: number };
  review: ReviewDto | null;
  preRead: {
    /** Week: the week's daily entries. Month: the month's daily entries. */
    entries: EntryDto[];
    /** Month only: the month's weekly reviews. */
    weeklyReviews: ReviewDto[];
    daysReflected: number;
    intentions: { date: string; text: string; outcome: IntentionOutcome | null }[];
    /** Average feel per day that has one. */
    feel: { date: string; feel: number }[];
    /** Week: the week's jottings, oldest first. Month: always empty. */
    jottings: JottingDto[];
  };
  /** Previous / next period keys for navigation. */
  prevKey: string;
  nextKey: string | null;
}

export interface InsightsDto {
  totalEntries: number;
  /** Last 12 weeks, oldest first; one cell per day. */
  rhythm: { date: string; reflected: boolean; isWorkingDay: boolean }[];
  /** Weekly average feel, last 12 weeks, oldest first. null = no data that week. */
  feelByWeek: { weekKey: string; average: number | null }[];
  /** Intention outcomes over the last 4 weeks. */
  intentions: { held: number; partly: number; not: number; unanswered: number };
}

export interface PushDeviceDto {
  id: string;
  endpoint: string;
  label: string;
  createdAt: number;
  lastSuccessAt: number | null;
}

/* ------------------------------------------------------------------------ */
/* Coach                                                                    */
/* ------------------------------------------------------------------------ */

export interface CoachStateDto {
  /** A key is stored. */
  configured: boolean;
  /** Last four characters of the stored key, for display. */
  keyHint: string | null;
  enabled: boolean;
  tier: CoachTier;
  /** Per-touchpoint automatic generation (on save / on opening a review). */
  touchpoints: Record<CoachTouchpoint, boolean>;
  /** Optional free text: role, current focus, feedback style (≤ 600). */
  profile: string;
  /** Set when the provider said the key or account needs attention. */
  pausedReason: CoachErrorKind | null;
  usage: { month: string; calls: number; estimatedCents: number; ceilingCents: number };
}

export type CoachTarget =
  | { kind: "entry"; date: string; type: EntryType }
  | { kind: "review"; periodType: PeriodType; periodKey: string };

export interface CoachNoteDto {
  id: string;
  target: CoachTarget;
  output: CoachOutput;
  model: string;
  createdAt: number;
  /** Experiment aliases in the output ("x1") mapped to experiment ids. */
  experimentIds: Record<string, string>;
}

export interface CoachSentDto {
  noteId: string;
  model: string;
  /** The exact user message sent. The system prompt is the same for everyone. */
  sentText: string;
  inputTokens: number;
  outputTokens: number;
}

export type ExperimentStatus = "active" | "done" | "dropped";

export interface ExperimentDto extends ExperimentDraft {
  id: string;
  status: ExperimentStatus;
  /** The coach note it came from, if any. */
  sourceNoteId: string | null;
  reviewAfterDays: number;
  createdAt: number;
  closedAt: number | null;
  checkins: { date: string; outcome: CheckinOutcome; evidence: string | null }[];
}

export interface CoachMemoryItemDto {
  id: string;
  kind: "weekly" | "monthly";
  periodKey: string;
  text: string;
  stale: boolean;
  editedByUser: boolean;
  updatedAt: number;
}

export interface CoachMemoryDto {
  memories: CoachMemoryItemDto[];
  themes: {
    key: string;
    label: string;
    kind: string;
    count: number;
    lastSeen: string;
  }[];
  experiments: ExperimentDto[];
}

export type { TalkToWho };
