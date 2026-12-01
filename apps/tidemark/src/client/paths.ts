import type { EntryType, PeriodType } from "../shared/domain";

const withNext = (path: string, next?: string) =>
  next && next !== "/" ? `${path}?next=${encodeURIComponent(next)}` : path;

export const paths = {
  landing: () => "/",
  signIn: (next?: string) => withNext("/sign-in", next),
  signUp: (next?: string) => withNext("/sign-up", next),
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
