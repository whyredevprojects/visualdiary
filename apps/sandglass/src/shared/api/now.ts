/**
 * DTOs for the Now screen and punches.
 *
 *   GET    /now                          NowDto
 *   POST   /punch                        PunchResultDto ← PunchInput
 *   POST   /punch/undo                   PunchResultDto ← UndoPunchInput
 *   POST   /punch/resolve-review         PunchResultDto ← ResolveReviewInput
 *   PATCH  /now/absences/:id             AbsenceDto     ← AbsenceNoteInput
 *   PATCH  /now/days/:date/shortfall     WorkDayDto     ← ShortfallInput
 *
 * Every punch carries a client-generated id (`clientId`). A retried or
 * queued punch with an id the server has already applied returns the
 * stored result (`replayed: true`) instead of applying it again.
 */

import type { Instant, LocalDate, ReviewEndOption } from "../domain";
import type { WorkDayDto } from "./common";

/** What a punch button does. */
export type PunchAction = "clock_in" | "lunch" | "step_out" | "back" | "done";

/** The Lunch button on today's day: whether it applies and whether it is still paid. */
export interface LunchAvailabilityDto {
  /** The built-in Lunch allowance applies on today's weekday (snapshot). */
  applies: boolean;
  /** A paid use is left today (false once lunch was taken, or when it doesn't apply). */
  available: boolean;
  allowanceId: string | null;
  /** The allowance's length in minutes (0 when it doesn't apply). */
  minutes: number;
  /** The tag lunch absences get. */
  tagId: string | null;
}

/** A day with a forgotten clock-out ("When did you leave on Tuesday?"). */
export interface ReviewDto {
  day: WorkDayDto;
  /** The open segment that needs an end. */
  segmentId: string;
  segmentStart: Instant;
  /** One-tap answers (reviewEndOptions); the UI also offers a custom time. */
  options: ReviewEndOption[];
}

export interface NowDto {
  /** Today's work date (04:00 rollover in the user's zone). */
  today: LocalDate;
  /** The week containing today (settings.weekStartsOn), oldest first; today is one of them. */
  week: WorkDayDto[];
  /** Earlier days (and today past the maximum session) that need an end time. */
  reviews: ReviewDto[];
  lunch: LunchAvailabilityDto;
  serverNow: Instant;
}

/** What the server did beyond the punch itself, worth telling the user about. */
export type PunchNotice =
  /** An earlier day's forgotten clock-out was closed at the moment it hit zero, to clock in. */
  | { kind: "review_closed"; date: LocalDate; at: Instant }
  /** Clocking in again after "Done" turned the gap into an absence (ask to tag it). */
  | { kind: "gap_created"; absenceId: string }
  /** Lunch had no paid allowance left (or none applies today): it is unpaid. */
  | { kind: "lunch_unpaid" }
  /** The punch arrived late or was backdated, so its rows carry the edited mark. */
  | { kind: "edited" };

export type PunchLogAction = PunchAction | "resolve_review";

export interface PunchResultDto {
  clientId: string;
  action: PunchLogAction;
  /** The work date the punch applied to. */
  date: LocalDate;
  at: Instant;
  /** The absence this punch opened (step out, lunch), for the tag sheet. */
  absenceId: string | null;
  notices: PunchNotice[];
  /** True when this was a retry of a punch applied earlier. */
  replayed: boolean;
  /** True once the punch has been undone. */
  undone: boolean;
  /** Fresh state after the punch. */
  now: NowDto;
}
