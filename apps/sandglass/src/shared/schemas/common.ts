/**
 * Request-body building blocks shared by every feature, so the browser and
 * the Worker validate alike. Foundation-owned; feature slices put their
 * request schemas in src/shared/schemas/<feature>.ts and import these.
 */

import { isValidDate } from "@workspace/dates";
import { z } from "zod";
import { OVERRIDE_TYPES, REMINDER_KINDS, TAG_COLORS, type WeekSchedule } from "../domain";

/** A real calendar date "YYYY-MM-DD" in 1900–2999. */
export const localDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD")
  .refine((d) => isValidDate(d) && d >= "1900-01-01" && d <= "2999-12-31", "Not a real date");

/** "HH:MM", 24-hour, any minute. */
export const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");

/** Epoch milliseconds (an instant). */
export const instant = z
  .number()
  .int()
  .min(Date.UTC(1900, 0, 1))
  .max(Date.UTC(3000, 0, 1));

/** A client-generated punch id (idempotency key): a UUID. */
export const clientId = z.uuid();

export const entityId = z.string().min(1).max(64);

export const weekday = z.union([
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

/** Whole minutes in a day (0–24 h). */
export const dayMinutes = z
  .number()
  .int()
  .min(0)
  .max(24 * 60);

export const daySchedule = z.object({ targetMinutes: dayMinutes, start: localTime });

export const weekSchedule = z
  .tuple([
    daySchedule,
    daySchedule,
    daySchedule,
    daySchedule,
    daySchedule,
    daySchedule,
    daySchedule,
  ])
  .transform((v): WeekSchedule => v);

export const tagColor = z.enum(TAG_COLORS);
export const overrideType = z.enum(OVERRIDE_TYPES);
export const reminderKind = z.enum(REMINDER_KINDS);
export const roundingStep = z.union([z.literal(0), z.literal(5), z.literal(6), z.literal(15)]);

export const note = z.string().trim().max(280);
