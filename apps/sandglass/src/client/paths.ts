/**
 * Every route in the app. Links are built with these,
 * never with string literals, so routes can move in one place.
 */

import { loginPath } from "@workspace/accounts/client/core";
import { type NowAction, nowUrl } from "../shared/now/actions";

/** Actions a deep link (manifest shortcut, notification) can ask the Now screen to perform. */
export type { NowAction } from "../shared/now/actions";

export const paths = {
  landing: () => "/",
  /**
   * The central login page (via this app's /api/auth/login), coming back to
   * `next`. A server URL: use it as a plain href, never a router `Link`.
   */
  signIn: (next?: string) => loginPath(next ?? "/"),
  signUp: (next?: string) => loginPath(next ?? "/", { mode: "signup" }),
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
