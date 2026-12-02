/**
 * DTOs for the timesheet, history and day editing.
 *
 * Endpoints (all under /api, behind sign-in):
 *   POST   /days/:date                         WorkDayDto   add a missed day by hand
 *   POST   /days/:date/segments                WorkDayDto   ← AddSegmentInput
 *   PATCH  /days/:date/segments/:id            WorkDayDto   ← EditSegmentInput
 *   DELETE /days/:date/segments/:id            WorkDayDto
 *   POST   /days/:date/absences                WorkDayDto   ← AddAbsenceInput
 *   PATCH  /days/:date/absences/:id            WorkDayDto   ← EditAbsenceInput
 *   DELETE /days/:date/absences/:id            WorkDayDto
 *   PUT    /days/:date/override                WorkDayDto   ← SetOverrideInput
 *   DELETE /days/:date/override                WorkDayDto
 *   GET    /timesheet/:periodStart             TimesheetDto
 *   POST   /timesheet/:periodStart/submitted   SubmissionDto
 *   DELETE /timesheet/:periodStart/submitted   SubmissionDto
 *
 * Every write to a day in a pay period marked as submitted answers 409
 * `period_submitted` (PeriodSubmittedError) unless the request carries
 * `?confirmSubmitted=1`: the browser warns, then repeats it.
 */

import type { Instant, PayPeriod } from "../domain";
import type { Timesheet } from "../export/timesheet";
import type { WorkDayDto } from "./common";

export type {
  AddAbsenceInput,
  AddSegmentInput,
  EditAbsenceInput,
  EditSegmentInput,
  SetOverrideInput,
} from "../schemas/timesheet";

export const PERIOD_SUBMITTED = "period_submitted";
export const CONFIRM_SUBMITTED_PARAM = "confirmSubmitted";

export interface TimesheetDto {
  period: PayPeriod;
  /** When the period was marked as submitted; null if not. */
  submittedAt: Instant | null;
  /** Every date of the period, in order (for live recomputation and row details). */
  days: WorkDayDto[];
  /** Built with the user's display settings at `computedAt`. */
  sheet: Timesheet;
  computedAt: Instant;
}

export interface SubmissionDto {
  periodStart: string;
  submittedAt: Instant | null;
}
