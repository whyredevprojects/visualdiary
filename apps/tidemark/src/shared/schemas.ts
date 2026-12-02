/** Request-body schemas, shared so the browser and the Worker validate alike. */

import { z } from "zod";
import {
  COACH_TIERS,
  ENTRY_STATUSES,
  ENTRY_TYPES,
  FEEL_MAX,
  FEEL_MIN,
  INTENTION_OUTCOMES,
  LIMITS,
  MORNING_FORMS,
  PERIOD_TYPES,
} from "./domain";
import { isAllowedPushEndpoint } from "./push";

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");
/** "HH:MM" in 15-minute steps. */
export const localTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):(00|15|30|45)$/, "Use HH:MM in 15-minute steps");
export const weekKey = z.string().regex(/^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/, "Expected YYYY-Www");
export const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Expected YYYY-MM");
export const entryType = z.enum(ENTRY_TYPES);
export const periodType = z.enum(PERIOD_TYPES);
const weekday = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
  z.literal(7),
]);

/** Validates an IANA zone with the runtime's own tz database. */
export const timeZone = z
  .string()
  .min(1)
  .max(64)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "Unknown time zone");

const nudge = z.object({ enabled: z.boolean(), time: localTime });

export const updateSettingsSchema = z
  .object({
    timeZone,
    workingDays: z.array(weekday).max(7),
    nudges: z
      .object({
        morning: nudge,
        evening: nudge,
        weekly: nudge,
        monthly: nudge,
      })
      .partial(),
    routine: z
      .object({
        morning: z.boolean(),
        evening: z.boolean(),
        weekly: z.boolean(),
        monthly: z.boolean(),
      })
      .partial(),
    followUpEnabled: z.boolean(),
    quietHours: z.object({ start: localTime, end: localTime }),
    pausedUntil: isoDate.nullable(),
  })
  .partial();
export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;

const dailyAnswer = z.string().max(LIMITS.dailyAnswerMax);
const intention = z.string().max(LIMITS.intentionMax);

export const saveEntrySchema = z.object({
  form: z.enum(MORNING_FORMS).nullable().default(null),
  wentWell: dailyAnswer.default(""),
  didntGo: dailyAnswer.default(""),
  doDifferently: intention.default(""),
  intentionOutcome: z.enum(INTENTION_OUTCOMES).nullable().default(null),
  feel: z.number().int().min(FEEL_MIN).max(FEEL_MAX).nullable().default(null),
  status: z.enum(ENTRY_STATUSES),
  private: z.boolean().default(false),
});
export type SaveEntryInput = z.infer<typeof saveEntrySchema>;

export const jottingId = z.uuid();
const jottingText = z.string().trim().min(1, "Write a few words first").max(LIMITS.jottingMax);
export const createJottingSchema = z.object({
  text: jottingText,
  /** When it was written (device clock); the server clamps it. Omitted: now. */
  occurredAt: z.number().int().nonnegative().optional(),
  private: z.boolean().default(false),
});
export type CreateJottingInput = z.input<typeof createJottingSchema>;
export const updateJottingSchema = z
  .object({ text: jottingText, private: z.boolean() })
  .partial()
  .refine((v) => v.text !== undefined || v.private !== undefined, "Nothing to change");
export type UpdateJottingInput = z.infer<typeof updateJottingSchema>;

const reviewAnswer = z.string().max(LIMITS.reviewAnswerMax);
export const saveReviewSchema = z.object({
  answers: z.tuple([reviewAnswer, reviewAnswer, reviewAnswer, reviewAnswer]),
  status: z.enum(ENTRY_STATUSES),
  private: z.boolean().default(false),
});
export type SaveReviewInput = z.infer<typeof saveReviewSchema>;

export const pushSubscribeSchema = z.object({
  endpoint: z
    .url()
    .max(2048)
    .startsWith("https://")
    .refine(isAllowedPushEndpoint, "Not a supported push service"),
  keys: z.object({
    p256dh: z.string().min(20).max(200),
    auth: z.string().min(8).max(64),
  }),
  label: z.string().trim().max(LIMITS.deviceLabelMax).default("This device"),
});
export type PushSubscribeInput = z.infer<typeof pushSubscribeSchema>;

export const setCoachKeySchema = z.object({
  apiKey: z
    .string()
    .trim()
    .regex(/^sk-ant-[A-Za-z0-9_-]{20,200}$/, "That doesn't look like an Anthropic API key"),
});
export type SetCoachKeyInput = z.infer<typeof setCoachKeySchema>;

export const updateCoachSettingsSchema = z
  .object({
    enabled: z.boolean(),
    tier: z.enum(COACH_TIERS),
    touchpoints: z
      .object({
        morning: z.boolean(),
        evening: z.boolean(),
        weekly: z.boolean(),
        monthly: z.boolean(),
      })
      .partial(),
    profile: z.string().max(LIMITS.coachProfileMax),
  })
  .partial();
export type UpdateCoachSettingsInput = z.infer<typeof updateCoachSettingsSchema>;

export const requestCoachNoteSchema = z.object({
  target: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("entry"), date: isoDate, type: entryType }),
    z.object({
      kind: z.literal("review"),
      periodType,
      periodKey: z.string().max(10),
    }),
  ]),
  /** Generate a fresh note even if one exists for the same input. */
  regenerate: z.boolean().default(false),
  /**
   * "auto": the app asked by itself (after a save, on opening a review);
   * skipped without calling the provider while the coach is paused for
   * no_credit or spend_cap (§7.5). "manual": the person tapped; always
   * tried, and a success lifts the pause.
   */
  trigger: z.enum(["auto", "manual"]).default("manual"),
});
export type RequestCoachNoteInput = z.infer<typeof requestCoachNoteSchema>;

export const acceptExperimentSchema = z.object({
  /** The note that proposed it, and which proposal field. */
  noteId: z.string().min(1).max(64),
  /** Optional edits the user made before accepting. */
  title: z.string().trim().min(1).max(60).optional(),
  plan: z.string().trim().min(1).max(160).optional(),
});
export type AcceptExperimentInput = z.infer<typeof acceptExperimentSchema>;

export const updateExperimentSchema = z
  .object({
    status: z.enum(["active", "done", "dropped"]),
    title: z.string().trim().min(1).max(60),
    plan: z.string().trim().min(1).max(160),
  })
  .partial();
export type UpdateExperimentInput = z.infer<typeof updateExperimentSchema>;

export const checkinSchema = z.object({
  date: isoDate,
  outcome: z.enum(["did", "partly", "didnt", "unclear"]),
});
export type CheckinInput = z.infer<typeof checkinSchema>;

export const talkToResponseSchema = z.object({
  response: z.enum(["helpful", "not_now", "dont_suggest"]),
});
export type TalkToResponseInput = z.infer<typeof talkToResponseSchema>;

export const updateMemorySchema = z.object({
  text: z.string().trim().min(1).max(LIMITS.coachMemoryMax),
});
