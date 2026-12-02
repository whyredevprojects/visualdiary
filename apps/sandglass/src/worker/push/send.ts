/**
 * Web Push for Sandglass: the signing context, a user's devices, and
 * sending to them while keeping the device list healthy. Lifted from
 * Tidemark onto the shared @workspace/push package, which owns the protocol
 * and the rules for each push-service answer (RFC 8030 §5, §6):
 * - 404/410: the subscription is gone; removed at once.
 * - 413: our payload is too big (our bug); logged, not held against the device.
 * - 429 and 5xx: the service is busy; a Retry-After skips the device until then.
 * - Other 4xx and network errors: counted; removed after MAX_PUSH_FAILURES in a row.
 */

import {
  deviceUpdateFor,
  isDeviceReady,
  loadVapidKeys,
  type PushContext,
  type PushOutcome,
  sendOne as sendOneShared,
  vapidSubject,
} from "@workspace/push/server";
import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { PushDeviceDto } from "../../shared/api/settings";
import type { ReminderPayload } from "../../shared/reminders/planner";
import type { Database } from "../db/client";
import { type PushSubscriptionRow, pushSubscriptions } from "../db/schema";
import type { Env } from "../env";

export type { PushContext } from "@workspace/push/server";

/** Push signing context, or null when VAPID_PRIVATE_JWK isn't set. */
export async function pushContext(env: Pick<Env, "VAPID_PRIVATE_JWK" | "BETTER_AUTH_URL">) {
  const keys = loadVapidKeys(env.VAPID_PRIVATE_JWK);
  if (!keys) return null;
  const ctx: PushContext = { keys: await keys, subject: vapidSubject(env.BETTER_AUTH_URL) };
  return ctx;
}

export function sendOne(
  ctx: PushContext,
  sub: Pick<PushSubscriptionRow, "endpoint" | "p256dh" | "auth">,
  payload: ReminderPayload,
): Promise<PushOutcome> {
  return sendOneShared(ctx, sub, payload, { fallbackTopic: "sandglass" });
}

/** Sends to every device that isn't backing off; returns how many accepted the message. */
export async function sendToDevices(
  db: Database,
  ctx: PushContext,
  subs: readonly PushSubscriptionRow[],
  payload: ReminderPayload,
  now: number = Date.now(),
): Promise<number> {
  const ready = subs.filter((s) => isDeviceReady(s.backoffUntil, now));
  const outcomes = await Promise.all(ready.map((s) => sendOne(ctx, s, payload)));
  const writes = ready.flatMap((s, i): BatchItem<"sqlite">[] => {
    const where = and(eq(pushSubscriptions.id, s.id), eq(pushSubscriptions.userId, s.userId));
    const update = deviceUpdateFor(outcomes[i] ?? { kind: "failed" }, s.failureCount, now);
    switch (update.kind) {
      case "succeeded":
        return [
          db
            .update(pushSubscriptions)
            .set({ lastSuccessAt: update.at, failureCount: 0, backoffUntil: null })
            .where(where),
        ];
      case "delete":
        return [db.delete(pushSubscriptions).where(where)];
      case "backoff":
        return [db.update(pushSubscriptions).set({ backoffUntil: update.until }).where(where)];
      case "count_failure":
        return [
          db
            .update(pushSubscriptions)
            .set({ failureCount: sql`${pushSubscriptions.failureCount} + 1` })
            .where(where),
        ];
      default:
        return [];
    }
  });
  const [first, ...rest] = writes;
  if (first) await db.batch([first, ...rest]);
  return outcomes.filter((o) => o.kind === "sent").length;
}

export function userSubscriptions(db: Database, userId: string) {
  return db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)).all();
}

export function toPushDeviceDto(row: PushSubscriptionRow): PushDeviceDto {
  return {
    id: row.id,
    endpoint: row.endpoint,
    label: row.label,
    createdAt: row.createdAt,
    lastSuccessAt: row.lastSuccessAt,
  };
}
