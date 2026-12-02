/**
 * Sending Web Push messages to a user's devices, and keeping the device
 * list healthy. The protocol and the rules for each push-service answer
 * (RFC 8030 §5, §6) live in the shared @workspace/push package:
 * - 404/410: the subscription is gone; removed at once.
 * - 413: our payload is too big. That's our bug, not the device's: logged,
 *   and not counted against the device.
 * - 429 and 5xx: the push service is busy or down. Not counted either; a
 *   Retry-After skips that device until then (capped at a day).
 * - Other 4xx and network errors: counted; removed after MAX_PUSH_FAILURES
 *   in a row.
 */

import {
  deviceUpdateFor,
  isDeviceReady,
  type PushContext,
  type PushOutcome,
  sendOne as sendOneShared,
} from "@workspace/push/server";
import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { PushPayload } from "../../shared/push";
import type { Database } from "../db/client";
import { type PushSubscriptionRow, pushSubscriptions } from "../db/schema";

export {
  MAX_PUSH_BACKOFF_MS,
  MAX_PUSH_FAILURES,
  PUSH_TTL_SECONDS,
  type PushContext,
  type PushOutcome,
  parseRetryAfter,
} from "@workspace/push/server";

export function sendOne(
  ctx: PushContext,
  sub: Pick<PushSubscriptionRow, "endpoint" | "p256dh" | "auth">,
  payload: PushPayload,
): Promise<PushOutcome> {
  return sendOneShared(ctx, sub, payload, { fallbackTopic: "tidemark" });
}

/**
 * Sends to every device that isn't backing off; returns how many accepted
 * the message.
 */
export async function sendToDevices(
  db: Database,
  ctx: PushContext,
  subs: readonly PushSubscriptionRow[],
  payload: PushPayload,
): Promise<number> {
  const now = Date.now();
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
