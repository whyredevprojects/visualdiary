/**
 * Every route in the app. Links are built with these,
 * never with string literals, so routes can move in one place.
 */

import { type NowAction, nowUrl } from "../shared/now/actions";

/** Actions a deep link (manifest shortcut, notification) can ask the Now screen to perform. */
export type { NowAction } from "../shared/now/actions";

const withNext = (path: string, next?: string) =>
  next && next !== "/" ? `${path}?next=${encodeURIComponent(next)}` : path;

export const paths = {
  landing: () => "/",
  signIn: (next?: string) => withNext("/sign-in", next),
  signUp: (next?: string) => withNext("/sign-up", next),
  /** Onboarding: schedule, pay period, reminders (settings_pwa). */
  welcome: () => "/welcome",
  /** Home: the countdown. `action` performs a punch on arrival (shortcuts). */
  now: (action?: NowAction) => nowUrl(action),
  /** The pay period starting on `periodStart` (YYYY-MM-DD), or the current one. */
  timesheet: (periodStart?: string) => (periodStart ? `/timesheet/${periodStart}` : "/timesheet"),
  /** History calendar, optionally on a month ("2026-12"). */
  history: (month?: string) => (month ? `/history?month=${month}` : "/history"),
  /** One day: view and edit. */
  day: (date: string) => `/history/${date}`,
  /** Stats; `range` is week | period | month | year | all, `key` names the range. */
  stats: (range?: string, key?: string) =>
    range ? `/stats?range=${range}${key ? `&key=${encodeURIComponent(key)}` : ""}` : "/stats",
  tags: () => "/tags",
  settings: () => "/settings",
};
