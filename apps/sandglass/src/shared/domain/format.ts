/**
 * Formatting and rounding (concept §3 "Timesheet", §4 "Hours format").
 *
 * - The countdown is always H:MM:SS (seconds optional), overtime "+H:MM:SS".
 * - The official log wants decimal hours per day, 2 places by default
 *   (`8.75`); `8:45` is the alternative.
 * - Rounding (none / 5 / 6 / 15 minutes, to the nearest step) affects display
 *   and export only, never stored data, and applies per day: a week or
 *   period subtotal is the sum of the rounded days, so the column adds up
 *   on paper exactly as it does on screen.
 * - Decimal formatting is integer arithmetic, so 8:45 is "8.75", never
 *   "8.749999".
 */

import { zonedParts } from "@workspace/dates";
import type { ClockFormat, DisplayPrefs, RoundingStep } from "./settings";
import { HOUR, type Instant, MINUTE, msToMinutes, SECOND } from "./time";

const pad2 = (n: number) => String(n).padStart(2, "0");
/** The minus sign used in signed durations (U+2212, not a hyphen). */
export const MINUS = "−";

/** Rounds whole minutes to the nearest `step` (half up); 0 = none. */
export function roundMinutes(minutes: number, step: RoundingStep): number {
  if (step === 0) return minutes;
  return Math.floor(minutes / step + 0.5) * step;
}

/** A duration in ms → whole minutes rounded for the timesheet. */
export function timesheetMinutes(ms: number, step: RoundingStep): number {
  return roundMinutes(msToMinutes(Math.max(0, ms)), step);
}

/** 525 → "8.75" (places 2), "8.8" (1), "9" (0). Integer arithmetic only. */
export function formatDecimalHours(minutes: number, places = 2): string {
  const sign = minutes < 0 ? "-" : "";
  const scale = 10 ** places;
  const scaled = Math.floor((Math.abs(minutes) * scale) / 60 + 0.5);
  const whole = Math.floor(scaled / scale);
  const frac = scaled % scale;
  return places > 0 ? `${sign}${whole}.${String(frac).padStart(places, "0")}` : `${sign}${whole}`;
}

/** 525 → "8:45". Negative values get the minus sign. */
export function formatHoursMinutes(minutes: number): string {
  const sign = minutes < 0 ? MINUS : "";
  const abs = Math.abs(minutes);
  return `${sign}${Math.floor(abs / 60)}:${pad2(abs % 60)}`;
}

/** Minutes in the user's hours format ("8.75" or "8:45"). */
export function formatHours(
  minutes: number,
  prefs: Pick<DisplayPrefs, "hoursFormat" | "decimalPlaces">,
): string {
  return prefs.hoursFormat === "decimal"
    ? formatDecimalHours(minutes, prefs.decimalPlaces)
    : formatHoursMinutes(minutes);
}

/** A duration as H:MM (rounded to the nearest minute). */
export function formatDurationHm(ms: number): string {
  return formatHoursMinutes(msToMinutes(ms));
}

/** A duration as H:MM:SS or H:MM, truncated (for counting up). */
function hms(ms: number, seconds: boolean): string {
  const total = Math.floor(Math.max(0, ms) / SECOND);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return seconds ? `${h}:${pad2(m)}:${pad2(s)}` : `${h}:${pad2(m)}`;
}

/**
 * The hero digits: remaining time counting down ("3:12:40"), then overtime
 * counting up ("+0:12:40"). Remaining rounds up to the next second (or
 * minute) so the display reads 0:00:00 exactly when the target is reached.
 */
export function formatCountdown(remainingMs: number, overtimeMs: number, seconds = true): string {
  if (remainingMs > 0) {
    const unit = seconds ? SECOND : MINUTE;
    return hms(Math.ceil(remainingMs / unit) * unit, seconds);
  }
  return overtimeMs > 0 ? `+${hms(overtimeMs, seconds)}` : hms(0, seconds);
}

/** "+0:20" / "−0:20" / "0:00". */
export function formatSignedHm(ms: number): string {
  const minutes = msToMinutes(ms);
  if (minutes === 0) return "0:00";
  return minutes > 0 ? `+${formatHoursMinutes(minutes)}` : formatHoursMinutes(minutes);
}

/** "0:20 ahead" / "1:05 behind" / "even". */
export function describeBalance(ms: number): string {
  const minutes = msToMinutes(ms);
  if (minutes === 0) return "even";
  return `${formatHoursMinutes(Math.abs(minutes))} ${minutes > 0 ? "ahead" : "behind"}`;
}

/** Wall-clock time of `instant` in `timeZone`: "18:05" or "6:05 pm". */
export function formatClock(instant: Instant, timeZone: string, clock: ClockFormat = "24"): string {
  const { hour, minute } = zonedParts(instant, timeZone);
  if (clock === "24") return `${pad2(hour)}:${pad2(minute)}`;
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${pad2(minute)} ${hour < 12 ? "am" : "pm"}`;
}

/** Spoken form for screen readers and the ring label: "6 hours 12 minutes". */
export function spokenDuration(ms: number): string {
  const minutes = msToMinutes(Math.abs(ms));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const parts = [];
  if (h > 0) parts.push(`${h} ${h === 1 ? "hour" : "hours"}`);
  if (m > 0 || h === 0) parts.push(`${m} ${m === 1 ? "minute" : "minutes"}`);
  return parts.join(" ");
}

/** Hours as a plain number for charts (not for display): 8.75. */
export const msToHours = (ms: number): number => ms / HOUR;
