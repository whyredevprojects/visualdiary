/**
 * Request schemas for the Now screen and punches. The browser and the
 * Worker validate alike.
 */

import { z } from "zod";
import { clientId, entityId, instant, localDate, note } from "./common";

export const punchActionSchema = z.enum(["clock_in", "lunch", "step_out", "back", "done"]);

/** POST /punch */
export const punchSchema = z
  .object({
    clientId,
    action: punchActionSchema,
    /** The device's time of the tap. */
    at: instant,
    /** "Started earlier": the time was picked, not tapped (marked edited). */
    backdated: z.boolean().optional(),
    /** Step out: an optional tag and note right away (usually set later). */
    tagId: entityId.nullable().optional(),
    note: note.nullable().optional(),
    /**
     * The account the punch was queued under. A replayed punch sent with
     * another account's session is refused (409 wrong_user), not applied.
     */
    expectUserId: z.string().min(1).max(128).optional(),
  })
  .strict();
export type PunchInput = z.input<typeof punchSchema>;

/** POST /punch/undo: the punch to reverse, by its client id. */
export const undoPunchSchema = z.object({ clientId }).strict();
export type UndoPunchInput = z.input<typeof undoPunchSchema>;

/** POST /punch/resolve-review: when the user left on a day that needs review. */
export const resolveReviewSchema = z
  .object({
    clientId,
    date: localDate,
    end: instant,
  })
  .strict();
export type ResolveReviewInput = z.input<typeof resolveReviewSchema>;

/** PATCH /now/absences/:id: tag and note only (times are edited on the day view). */
export const absenceNoteSchema = z
  .object({
    tagId: entityId.nullable().optional(),
    note: note.nullable().optional(),
  })
  .strict();
export type AbsenceNoteInput = z.input<typeof absenceNoteSchema>;

/** PATCH /now/days/:date/shortfall: "Left early: appointment". */
export const shortfallSchema = z
  .object({
    tagId: entityId.nullable().optional(),
    note: note.nullable().optional(),
  })
  .strict();
export type ShortfallInput = z.input<typeof shortfallSchema>;
