/**
 * The every-minute reminder run (concept §3 "PWA, install and reminders").
 * Called from index.ts `scheduled`.
 *
 * 1. One indexed query: reminder_state rows with next_at <= now. A run with
 *    nothing due ends there.
 * 2. Per due user: load settings, devices and today's work day, and ask the
 *    pure planner (src/shared/reminders/planner.ts) what is due.
 * 3. Claim each reminder in reminder_log (user, kind, key) before sending,
 *    so overlapping runs can never send one twice; then Web Push.
 * 4. Store the planner's next_at.
 *
 * Writes that change when a reminder is due call
 * `refreshReminderState(db, userId, now)`: punches and day edits through the
 * `refreshRemindersAfterWrite` middleware, settings and push routes directly,
 * so the next run sees it at once. Without that call a day in progress is still
 * looked at every ACTIVE_RECHECK_MS.
 */

import { addDays } from "@workspace/dates";
import { and, asc, eq, gte, isNotNull, lt, lte } from "drizzle-orm";
import { workDateOf } from "../../shared/domain";
import { planReminders, type ReminderPlan, sentKey } from "../../shared/reminders/planner";
import { computeRecord, loadDays, windowOf } from "../days";
import { createDatabase, type Database } from "../db/client";
import { reminderLog, reminderState, type SettingsRow, settings } from "../db/schema";
import type { Env } from "../env";
import { type PushContext, pushContext, sendToDevices, userSubscriptions } from "../push/send";
import { displayOf, parseReminders, payPeriodOf, settingsContext } from "../settings";

/** Users handled per run (the rest stay due and go next minute). */
export const REMINDER_BATCH = 50;
/** Sent-reminder rows older than this are deleted. */
export const REMINDER_LOG_RETENTION_MS = 45 * 24 * 60 * 60_000;
/** A user whose planning failed is retried after this long. */
const RETRY_AFTER_ERROR_MS = 5 * 60_000;

/** The plan for one user at `now` (no writes). */
export async function planForUser(
  db: Database,
  row: SettingsRow,
  now: number,
): Promise<ReminderPlan> {
  const ctx = settingsContext(row);
  const today = workDateOf(now, ctx.timeZone, ctx.rolloverHour);
  const [records, sentRows] = await Promise.all([
    loadDays(db, ctx, addDays(today, -1), today),
    db
      .select({ kind: reminderLog.kind, key: reminderLog.key })
      .from(reminderLog)
      .where(and(eq(reminderLog.userId, row.userId), gte(reminderLog.sentAt, now - 3 * 86_400_000)))
      .all(),
  ]);
  const todayRecord = records.find((r) => r.date === today);
  if (!todayRecord) throw new Error(`loadDays returned no record for ${today}`);
  const earlier = records.filter((r) => r.date < today);
  return planReminders({
    now,
    enabled: parseReminders(row.reminders),
    quietHours: { start: row.quietStart, end: row.quietEnd },
    pausedUntil: row.pausedUntil,
    timeZone: ctx.timeZone,
    rolloverHour: ctx.rolloverHour,
    schedule: ctx.schedule,
    payPeriod: payPeriodOf(row),
    clockFormat: displayOf(row).clockFormat,
    today: {
      day: todayRecord.day,
      totals: computeRecord(todayRecord, ctx, now),
      window: windowOf(todayRecord, ctx),
    },
    openElsewhere: earlier.some((r) => r.segments.some((s) => s.endAt === null)),
    sent: new Set(sentRows.map((s) => sentKey(s.kind, s.key))),
  });
}

async function storeNextAt(db: Database, userId: string, nextAt: number | null, now: number) {
  await db
    .insert(reminderState)
    .values({ userId, nextAt, updatedAt: now })
    .onConflictDoUpdate({ target: reminderState.userId, set: { nextAt, updatedAt: now } });
}

/**
 * Recomputes when the user's next reminder could be due. Call after any
 * write that changes it (punches, edits, overrides, reminder settings,
 * devices). Users without a device get next_at null (nothing to send).
 * Never sends anything itself: a reminder already due is left for the
 * next cron run (next_at = now).
 */
export async function refreshReminderState(
  db: Database,
  userId: string,
  now: number = Date.now(),
): Promise<void> {
  const [row, subs] = await Promise.all([
    db.select().from(settings).where(eq(settings.userId, userId)).get(),
    userSubscriptions(db, userId),
  ]);
  if (!row || subs.length === 0) {
    await storeNextAt(db, userId, null, now);
    return;
  }
  const plan = await planForUser(db, row, now);
  await storeNextAt(db, userId, plan.due.length > 0 ? now : plan.nextAt, now);
}

/** Plans, sends and reschedules one user; returns how many reminders went out. */
export async function processUser(
  db: Database,
  push: PushContext,
  userId: string,
  now: number,
): Promise<number> {
  const row = await db.select().from(settings).where(eq(settings.userId, userId)).get();
  if (!row) {
    await db.delete(reminderState).where(eq(reminderState.userId, userId));
    return 0;
  }
  const subs = await userSubscriptions(db, userId);
  if (subs.length === 0) {
    await storeNextAt(db, userId, null, now);
    return 0;
  }
  const plan = await planForUser(db, row, now);
  let sent = 0;
  for (const reminder of plan.due) {
    // Claim first: a concurrent run that loses the insert sends nothing.
    const claimed = await db
      .insert(reminderLog)
      .values({ userId, kind: reminder.kind, key: reminder.key, sentAt: now })
      .onConflictDoNothing()
      .returning({ key: reminderLog.key })
      .get();
    if (!claimed) continue;
    sent += (await sendToDevices(db, push, subs, reminder.payload, now)) > 0 ? 1 : 0;
  }
  await db
    .delete(reminderLog)
    .where(
      and(eq(reminderLog.userId, userId), lt(reminderLog.sentAt, now - REMINDER_LOG_RETENTION_MS)),
    );
  await storeNextAt(db, userId, plan.nextAt, now);
  return sent;
}

export async function runReminders(env: Env, now: number): Promise<void> {
  const db = createDatabase(env.DB);
  const due = await db
    .select({ userId: reminderState.userId })
    .from(reminderState)
    .where(and(isNotNull(reminderState.nextAt), lte(reminderState.nextAt, now)))
    .orderBy(asc(reminderState.nextAt))
    .limit(REMINDER_BATCH)
    .all();
  if (due.length === 0) return;

  const push = await pushContext(env);
  if (!push) {
    // Push isn't configured here: nothing could be sent, so stop asking.
    for (const { userId } of due) await storeNextAt(db, userId, null, now);
    return;
  }
  for (const { userId } of due) {
    try {
      await processUser(db, push, userId, now);
    } catch (error) {
      console.error("Reminder planning failed", { userId, error: String(error) });
      await storeNextAt(db, userId, now + RETRY_AFTER_ERROR_MS, now).catch(() => undefined);
    }
  }
}
