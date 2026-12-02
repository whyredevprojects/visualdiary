/**
 * The cron handler (every 5 minutes): for every user with at least one push
 * subscription, plan the due nudges, claim each in nudge_log (the unique
 * key makes a nudge go out at most once even if two runs overlap), then
 * send it to all of the user's devices.
 */

import { describeError } from "@workspace/accounts/server";
import { and, desc, eq, gte, inArray, max } from "drizzle-orm";
import { addDays, localDate } from "../../shared/dates";
import { candidateReviewPeriods } from "../../shared/periods";
import { createDatabase, type Database } from "../db/client";
import {
  entries,
  nudgeLog,
  pushSubscriptions,
  reviews,
  type SettingsRow,
  settings,
} from "../db/schema";
import type { Env } from "../env";
import { skippedThrough } from "../journal";
import { newId } from "../lib/ids";
import { type PushContext, sendToDevices, userSubscriptions } from "../push/send";
import { loadVapidKeys, vapidSubject } from "../push/vapid";
import { nudgeSettings, parseWorkingDays, routineOf } from "../settings";
import { type NudgeLogKind, type NudgeSettings, type NudgeState, planNudges } from "./plan";

/** Users processed in parallel per run. */
export const USER_CONCURRENCY = 8;
const LOG_LOOKBACK_MS = 16 * 86_400_000;
const ID_CHUNK = 90;

export function toNudgeSettings(row: SettingsRow): NudgeSettings {
  return {
    timeZone: row.timeZone,
    workingDays: parseWorkingDays(row.workingDays),
    nudges: nudgeSettings(row),
    routine: routineOf(row),
    followUpEnabled: row.followUpEnabled,
    quietHours: { start: row.quietStart, end: row.quietEnd },
    pausedUntil: row.pausedUntil,
    autoPaused: row.autoPaused,
    lastActiveAt: row.lastActiveAt,
    quietResetAt: row.quietResetAt,
    createdAt: row.createdAt,
  };
}

export async function loadNudgeState(
  db: Database,
  userId: string,
  timeZone: string,
  now: number,
): Promise<NudgeState> {
  const today = localDate(now, timeZone);
  const periods = candidateReviewPeriods(today);
  const [recent, last, reviewRows, log, skipped] = await Promise.all([
    db
      .select({ date: entries.date, type: entries.type })
      .from(entries)
      .where(and(eq(entries.userId, userId), gte(entries.date, addDays(today, -21))))
      .all(),
    db
      .select({ date: max(entries.date) })
      .from(entries)
      .where(eq(entries.userId, userId))
      .get(),
    db
      .select({ type: reviews.periodType, key: reviews.periodKey })
      .from(reviews)
      .where(
        and(
          eq(reviews.userId, userId),
          inArray(
            reviews.periodKey,
            periods.map((p) => p.key),
          ),
        ),
      )
      .all(),
    db
      .select({ kind: nudgeLog.kind, targetKey: nudgeLog.targetKey, sentAt: nudgeLog.sentAt })
      .from(nudgeLog)
      .where(and(eq(nudgeLog.userId, userId), gte(nudgeLog.sentAt, now - LOG_LOOKBACK_MS)))
      .orderBy(desc(nudgeLog.sentAt))
      .all(),
    skippedThrough(db, userId, periods),
  ]);
  return {
    entryKeys: new Set(recent.map((e) => `${e.date}:${e.type}`)),
    lastEntryDate: last?.date ?? null,
    reviewKeys: new Set(reviewRows.map((r) => `${r.type}:${r.key}`)),
    skipped,
    log: log.map((l) => ({ ...l, kind: l.kind as NudgeLogKind })),
  };
}

/** Plans, claims and sends one user's due nudges. Returns how many were sent. */
export async function processUser(
  db: Database,
  push: PushContext,
  row: SettingsRow,
  now: number,
): Promise<number> {
  const subs = await userSubscriptions(db, row.userId);
  if (subs.length === 0) return 0;
  const state = await loadNudgeState(db, row.userId, row.timeZone, now);
  const planned = planNudges(now, toNudgeSettings(row), state, subs.length);
  let sent = 0;
  for (const nudge of planned) {
    // Claim first: if another run already logged this nudge, skip it.
    const claimed = await db
      .insert(nudgeLog)
      .values({
        id: newId(),
        userId: row.userId,
        kind: nudge.kind,
        targetKey: nudge.targetKey,
        sentAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: nudgeLog.id })
      .get();
    if (!claimed) continue;
    for (const extra of nudge.alsoLog) {
      await db
        .insert(nudgeLog)
        .values({ id: newId(), userId: row.userId, ...extra, sentAt: now })
        .onConflictDoNothing();
    }
    const delivered = await sendToDevices(db, push, subs, nudge.payload);
    await db.update(nudgeLog).set({ delivered }).where(eq(nudgeLog.id, claimed.id));
    if (nudge.pauseAfter) {
      await db.update(settings).set({ autoPaused: true }).where(eq(settings.userId, row.userId));
    }
    sent++;
  }
  return sent;
}

/** Runs `fn` over `items` with at most `limit` in flight. */
export async function mapWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      await fn(item);
    }
  });
  await Promise.all(workers);
}

export async function runScheduler(
  env: Pick<Env, "DB" | "VAPID_PRIVATE_JWK" | "BETTER_AUTH_URL">,
  now: number,
  options: { fetch?: typeof fetch } = {},
): Promise<{ users: number; sent: number }> {
  const keys = loadVapidKeys(env.VAPID_PRIVATE_JWK);
  if (!keys) return { users: 0, sent: 0 };
  const push: PushContext = {
    keys: await keys,
    subject: vapidSubject(env.BETTER_AUTH_URL),
    ...(options.fetch ? { fetch: options.fetch } : {}),
  };
  const db = createDatabase(env.DB);
  const candidates = await db
    .selectDistinct({ userId: pushSubscriptions.userId })
    .from(pushSubscriptions)
    .all();
  if (candidates.length === 0) return { users: 0, sent: 0 };
  // D1 allows at most 100 bound parameters per query.
  const rows: SettingsRow[] = [];
  for (let i = 0; i < candidates.length; i += ID_CHUNK) {
    const ids = candidates.slice(i, i + ID_CHUNK).map((c) => c.userId);
    rows.push(
      ...(await db
        .select()
        .from(settings)
        .where(and(inArray(settings.userId, ids), eq(settings.autoPaused, false)))
        .all()),
    );
  }
  let sent = 0;
  await mapWithConcurrency(rows, USER_CONCURRENCY, async (row) => {
    try {
      sent += await processUser(db, push, row, now);
    } catch (error) {
      // One user's failure must not stop the others.
      console.error("Nudge run failed for a user", describeError(error));
    }
  });
  return { users: rows.length, sent };
}
