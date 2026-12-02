/**
 * Units. Instants are epoch milliseconds (UTC); durations are milliseconds
 * in arithmetic and whole minutes in settings and storage of targets.
 */

/** Epoch milliseconds. */
export type Instant = number;

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;

export const minutesToMs = (minutes: number): number => minutes * MINUTE;

/** Whole minutes in a duration, to the nearest minute (30 s rounds up). */
export const msToMinutes = (ms: number): number => Math.round(ms / MINUTE);

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));
