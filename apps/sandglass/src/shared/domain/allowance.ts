/**
 * Allowances (concept §2 "Lunch", §8.2–8.3). An allowance covers absence;
 * it is not a bonus:
 * - one use is one continuous absence; coming back ends it, and a second
 *   break is an ordinary unpaid absence (not splittable);
 * - a use covers min(absence length, allowance minutes): a 20-minute lunch
 *   credits 20, a 45-minute lunch credits 30 and loses 15;
 * - skipping lunch earns nothing.
 * Which absence draws on the allowance is decided when it starts
 * (`Absence.allowanceId`); the uses-per-day cap is enforced again here, in
 * start order, so bad data can never over-credit.
 */

import { type Instant, minutesToMs } from "./time";
import type { Absence, AllowanceRule, WorkDay } from "./types";

/** The built-in Lunch allowance for this day, if it applies today. */
export function lunchAllowanceOf(day: Pick<WorkDay, "allowances">): AllowanceRule | null {
  return day.allowances.find((a) => a.builtin === "lunch") ?? null;
}

/** Absences that drew on `rule`, in start order. */
function usesOf(rule: AllowanceRule, absences: readonly Absence[]): Absence[] {
  return absences.filter((a) => a.allowanceId === rule.id).sort((a, b) => a.start - b.start);
}

export interface AllowanceAvailability {
  rule: AllowanceRule;
  usesLeft: number;
}

/**
 * Whether a new absence starting now may draw on `allowanceId`. Null means
 * "no": the allowance doesn't apply today or is used up, so the absence is
 * ordinary unpaid time (the Lunch button says so before the tap).
 */
export function availableAllowance(
  day: Pick<WorkDay, "allowances" | "absences">,
  allowanceId: string,
): AllowanceAvailability | null {
  const rule = day.allowances.find((a) => a.id === allowanceId);
  if (!rule) return null;
  const usesLeft = rule.usesPerDay - usesOf(rule, day.absences).length;
  return usesLeft > 0 ? { rule, usesLeft } : null;
}

/** The covering limit (ms) for each absence id: 0 when it draws on nothing valid. */
export function allowanceLimits(
  day: Pick<WorkDay, "allowances" | "absences">,
): Map<string, number> {
  const limits = new Map<string, number>();
  for (const rule of day.allowances) {
    usesOf(rule, day.absences)
      .slice(0, Math.max(0, rule.usesPerDay))
      .forEach((a) => {
        limits.set(a.id, minutesToMs(rule.minutes));
      });
  }
  return limits;
}

/** Covered milliseconds of an absence lasting `durationMs` with limit `limitMs`. */
export function coveredMs(durationMs: number, limitMs: number): number {
  return Math.max(0, Math.min(durationMs, limitMs));
}

/** When an absence's allowance runs out (null without one). */
export function allowanceEndsAt(start: Instant, limitMs: number): Instant | null {
  return limitMs > 0 ? start + limitMs : null;
}
