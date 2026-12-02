import { describeError } from "@workspace/accounts/server";
import { createMiddleware } from "hono/factory";
import { getAuth } from "./auth";
import { refreshReminderState } from "./cron/reminders";
import { createDatabase } from "./db/client";
import type { AppEnv } from "./env";

export { requireUser, sameOriginOnly } from "@workspace/accounts/server";

export const withServices = createMiddleware<AppEnv>(async (c, next) => {
  c.set("db", createDatabase(c.env.DB));
  c.set("auth", getAuth(c.env));
  await next();
});

/** Writes that can move the next reminder: punches, Now edits, day edits and overrides. */
const REMINDER_WRITES = /^\/api\/(?:punch|now|days)(?:\/|$)/;

/**
 * After a successful write to day data, recompute when the user's next
 * reminder is due (reminder_state.next_at), so "Lunch is over" or "Still
 * clocked in" follow the punch at once instead of the planner's 5-minute
 * recheck. Failures are logged and never fail the write itself.
 */
export const refreshRemindersAfterWrite = createMiddleware<AppEnv>(async (c, next) => {
  await next();
  if (c.req.method === "GET" || c.res.status >= 400) return;
  if (!REMINDER_WRITES.test(c.req.path)) return;
  const user = c.get("user");
  if (!user) return;
  try {
    await refreshReminderState(c.var.db, user.id);
  } catch (error) {
    console.error("Reminder refresh failed", describeError(error));
  }
});
