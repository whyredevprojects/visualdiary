/**
 * Day overrides (concept §2 "Holidays, PTO, sick"): a holiday has target 0;
 * PTO and sick credit the day's full target by default, so the week balance
 * stays honest; a custom target replaces the scheduled one. Override credit
 * counts toward balances but is never exported: the official log wants
 * these days blank (concept §8.4).
 */

import type { DayOverride, OverrideType } from "./types";

export const OVERRIDE_TYPES: readonly OverrideType[] = ["holiday", "pto", "sick", "custom"];

export const OVERRIDE_LABELS: Readonly<Record<OverrideType, string>> = {
  holiday: "Holiday",
  pto: "PTO",
  sick: "Sick",
  custom: "Custom target",
};

/** The day's effective target in minutes. */
export function effectiveTargetMinutes(
  scheduledMinutes: number,
  override: DayOverride | null,
): number {
  if (!override) return scheduledMinutes;
  if (override.type === "holiday") return 0;
  return override.targetMinutes ?? scheduledMinutes;
}

/** Minutes credited by the override alone (no work). */
export function overrideCreditMinutes(override: DayOverride | null): number {
  return override ? Math.max(0, override.creditedMinutes) : 0;
}

/** The override a "Set day type" tap creates, before any custom values. */
export function defaultOverride(type: OverrideType, scheduledMinutes: number): DayOverride {
  switch (type) {
    case "holiday":
      return { type, targetMinutes: 0, creditedMinutes: 0, note: null };
    case "pto":
    case "sick":
      return { type, targetMinutes: null, creditedMinutes: scheduledMinutes, note: null };
    case "custom":
      return { type, targetMinutes: scheduledMinutes, creditedMinutes: 0, note: null };
  }
}

/** Override types whose days export blank (unless work was logged on them). */
export function isLeaveOverride(override: DayOverride | null): boolean {
  return override !== null && override.type !== "custom";
}
