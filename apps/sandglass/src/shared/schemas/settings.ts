/**
 * Settings, allowance, push and account-data request schemas. Keep existing
 * fields compatible: installed clients may send older shapes.
 */

import { isAllowedPushEndpoint } from "@workspace/push/shared";
import { z } from "zod";
import type { WeekSchedule } from "../domain";
import {
  entityId,
  localDate,
  localTime,
  reminderKind,
  roundingStep,
  timeZone,
  weekday,
  weekSchedule,
} from "./common";

const payPeriod = z.object({
  kind: z.enum(["weekly", "biweekly", "semi_monthly", "monthly"]),
  anchor: localDate,
  paydayOffsetDays: z.number().int().min(0).max(31),
});

const display = z
  .object({
    hoursFormat: z.enum(["decimal", "hm"]),
    decimalPlaces: z.number().int().min(0).max(4),
    clockFormat: z.enum(["24", "12"]),
    rounding: roundingStep,
    countdownSeconds: z.boolean(),
    showEvenTime: z.boolean(),
    celebrations: z.boolean(),
  })
  .partial();

/** PATCH /settings: every field optional; only the named ones change. */
export const updateSettingsSchema = z
  .object({
    timeZone,
    weekStartsOn: z.union([z.literal(1), z.literal(7)]),
    /** When the work day rolls over (local hour, 0–6; 4 by default). */
    rolloverHour: z.number().int().min(0).max(6),
    maxSessionMinutes: z
      .number()
      .int()
      .min(60)
      .max(24 * 60),
    schedule: weekSchedule,
    payPeriod,
    askReasonWhenEarly: z.boolean(),
    display,
    reminders: z.partialRecord(reminderKind, z.boolean()),
    quietHours: z.object({ start: localTime, end: localTime }),
    pausedUntil: localDate.nullable(),
    trackingSince: localDate,
  })
  .partial()
  .strict();

/** The PATCH body; the schedule may be the (readonly) domain WeekSchedule. */
export type UpdateSettingsInput = Omit<z.input<typeof updateSettingsSchema>, "schedule"> & {
  schedule?: WeekSchedule;
};

/* ── Allowances ───────────────────────────────────────────────────────── */

const weekdays = z
  .array(weekday)
  .max(7)
  .transform((days) => [...new Set(days)].sort((a, b) => a - b));

/** POST /allowances: e.g. "Coffee, 10 min, 2 per day, Mon–Fri". */
export const createAllowanceSchema = z
  .object({
    name: z.string().trim().min(1, "Give it a name").max(40),
    minutes: z.number().int().min(1).max(240),
    usesPerDay: z.number().int().min(1).max(10),
    weekdays,
    tagId: entityId.nullable().default(null),
  })
  .strict();
export type CreateAllowanceInput = z.input<typeof createAllowanceSchema>;

/** PATCH /allowances/:id: only the named fields change. */
export const updateAllowanceSchema = z
  .object({
    name: z.string().trim().min(1, "Give it a name").max(40),
    minutes: z.number().int().min(1).max(240),
    usesPerDay: z.number().int().min(1).max(10),
    weekdays,
    tagId: entityId.nullable(),
    sortOrder: z.number().int().min(0).max(1000),
  })
  .partial()
  .strict();
export type UpdateAllowanceInput = z.input<typeof updateAllowanceSchema>;

/* ── Push ─────────────────────────────────────────────────────────────── */

export const DEVICE_LABEL_MAX = 80;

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
  label: z.string().trim().max(DEVICE_LABEL_MAX).default("This device"),
});
export type PushSubscribeInput = z.input<typeof pushSubscribeSchema>;

export const pushUnsubscribeSchema = z.object({ endpoint: z.string().min(1).max(2048) });

/* ── Account data ─────────────────────────────────────────────────────── */

export const exportFormat = z.enum(["json", "csv"]);

/** DELETE /data: the body must say so, so a stray request can't wipe anything. */
export const deleteDataSchema = z.object({ confirm: z.literal("delete") }).strict();
