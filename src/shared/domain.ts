/**
 * Core domain constants shared by the Worker and the browser app.
 * Keep this file free of runtime dependencies so both sides can import it.
 */

export const SENTIMENTS = ["good", "neutral", "bad"] as const;
export type Sentiment = (typeof SENTIMENTS)[number];

export const TEAM_ROLES = ["admin", "member"] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export const LIMITS = {
  nameMax: 80,
  entryTextMax: 500,
  passwordMin: 10,
  passwordMax: 200,
  sprintWeeksMin: 1,
  sprintWeeksMax: 4,
} as const;

export const DEFAULT_SPRINT_WEEKS = 2;

/** Days of the working week shown on the board (Monday → Friday). */
export const WORKDAYS_PER_WEEK = 5;
