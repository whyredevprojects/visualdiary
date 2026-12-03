import { loginPath } from "@workspace/accounts/client/core";
import type { EntryType, PeriodType } from "../shared/domain";

export const paths = {
  landing: () => "/",
  /**
   * The central login page (via this app's /api/auth/login), coming back to
   * `next`. A server URL: use it as a plain href, never a router `Link`.
   */
  signIn: (next?: string) => loginPath(next ?? "/"),
  signUp: (next?: string) => loginPath(next ?? "/", { mode: "signup" }),
  welcome: () => "/welcome",
  today: () => "/today",
  /** Opens Today with the jotting composer (manifest shortcut). */
  jot: () => "/jot",
  write: (type: EntryType, date?: string) => (date ? `/write/${type}/${date}` : `/write/${type}`),
  journal: () => "/journal",
  day: (date: string) => `/journal/${date}`,
  review: (type: PeriodType, key: string) => `/review/${type}/${key}`,
  insights: () => "/insights",
  settings: () => "/settings",
  coachSettings: () => "/settings#coach",
  coachMemory: () => "/settings/coach/memory",
  support: () => "/support",
};
