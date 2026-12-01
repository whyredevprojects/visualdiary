/**
 * Request payload schemas. The Worker validates every body with these, and
 * the browser uses the inferred types so both sides agree on the contract.
 */

import { z } from "zod";
import { isIsoDate, isMonday } from "./dates";
import { DEFAULT_SPRINT_WEEKS, LIMITS, SENTIMENTS, TEAM_ROLES } from "./domain";

const name = z.string().trim().min(1, "Required").max(LIMITS.nameMax);
const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address"));
const id = z.string().min(1).max(64);

export const isoDate = z.string().refine(isIsoDate, "Expected a date like 2026-03-02");

/**
 * Sign-in and sign-up: the address to email a link and code to. Sign-up
 * is the same flow with an optional name for a new account.
 */
export const signupSchema = z.object({
  email,
  name: z.string().trim().max(LIMITS.nameMax).optional(),
});
export type SignupInput = z.infer<typeof signupSchema>;

/** The 6-digit code from the sign-in email. */
export const otpSchema = z.string().regex(/^\d{6}$/, "Enter the 6-digit code from the email");

export const createTeamSchema = z.object({ name });
export type CreateTeamInput = z.infer<typeof createTeamSchema>;

export const updateTeamSchema = z.object({ name });
export type UpdateTeamInput = z.infer<typeof updateTeamSchema>;

export const updateMemberSchema = z.object({ role: z.enum(TEAM_ROLES) });
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

const weeks = z.number().int().min(LIMITS.sprintWeeksMin).max(LIMITS.sprintWeeksMax);
// One refinement, not a chain: zod 4 keeps running later refinements after
// one fails, and isMonday() throws on a malformed date.
const sprintStart = z
  .string()
  .refine((v) => isIsoDate(v) && isMonday(v), "Sprints start on a Monday (a date like 2026-03-02)");

export const createSprintSchema = z.object({
  name,
  startDate: sprintStart,
  weeks: weeks.default(DEFAULT_SPRINT_WEEKS),
});
export type CreateSprintInput = z.input<typeof createSprintSchema>;

export const updateSprintSchema = z
  .object({ name, startDate: sprintStart, weeks })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type UpdateSprintInput = z.infer<typeof updateSprintSchema>;

const sentiment = z.enum(SENTIMENTS);
const entryText = z.string().trim().min(1, "Write something").max(LIMITS.entryTextMax);

export const createEntrySchema = z
  .object({ startDate: isoDate, endDate: isoDate, text: entryText, sentiment })
  .refine((v) => v.startDate <= v.endDate, {
    message: "End day must not be before start day",
    path: ["endDate"],
  });
export type CreateEntryInput = z.infer<typeof createEntrySchema>;

/** Date ordering is checked server-side against the merged entry. */
export const updateEntrySchema = z
  .object({ startDate: isoDate, endDate: isoDate, text: entryText, sentiment })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type UpdateEntryInput = z.infer<typeof updateEntrySchema>;

export const createLinkSchema = z
  .object({ fromEntryId: id, toEntryId: id })
  .refine((v) => v.fromEntryId !== v.toEntryId, "An entry cannot link to itself");
export type CreateLinkInput = z.infer<typeof createLinkSchema>;
