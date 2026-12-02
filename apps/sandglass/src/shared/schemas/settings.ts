/**
 * Settings request schemas. Owned by the `settings_pwa` slice (the
 * foundation wrote the first version so PATCH /settings works from day
 * one; extend it, keep existing fields compatible).
 */

import { z } from "zod";
import { localDate, localTime, reminderKind, roundingStep, timeZone, weekSchedule } from "./common";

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

export type UpdateSettingsInput = z.input<typeof updateSettingsSchema>;
