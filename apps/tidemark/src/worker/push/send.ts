/**
 * Sending Web Push messages to a user's devices, and keeping the device
 * list healthy: gone subscriptions (404/410) are removed at once, others
 * after repeated failures.
 */

import { describeError } from "@workspace/accounts/server";
import { and, eq, sql } from "drizzle-orm";
import type { PushPayload } from "../../shared/push";
import type { Database } from "../db/client";
import { type PushSubscriptionRow, pushSubscriptions } from "../db/schema";
import { encryptPayload } from "./encrypt";
import { type VapidKeys, vapidAuthorization } from "./vapid";

/** Subscriptions failing this many times in a row are removed. */
export const MAX_PUSH_FAILURES = 5;
/** Push services keep an undelivered nudge this long (seconds). */
export const PUSH_TTL_SECONDS = 4 * 60 * 60;

export interface PushContext {
  keys: VapidKeys;
  subject: string;
  /** Injectable for tests. */
  fetch?: typeof fetch;
}

export type PushOutcome = "sent" | "gone" | "failed";

export async function sendOne(
  ctx: PushContext,
  sub: Pick<PushSubscriptionRow, "endpoint" | "p256dh" | "auth">,
  payload: PushPayload,
): Promise<PushOutcome> {
  try {
    const body = await encryptPayload(
      new TextEncoder().encode(JSON.stringify(payload)),
      sub.p256dh,
      sub.auth,
    );
    const res = await (ctx.fetch ?? fetch)(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: await vapidAuthorization(ctx.keys, sub.endpoint, ctx.subject),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(PUSH_TTL_SECONDS),
        Urgency: "normal",
        // Replaces an undelivered message with the same topic (≤ 32 url-safe chars).
        Topic: payload.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || "tidemark",
      },
      body,
    });
    await res.body?.cancel();
    if (res.status === 404 || res.status === 410) return "gone";
    return res.ok ? "sent" : "failed";
  } catch (error) {
    console.error("Push send failed", describeError(error));
    return "failed";
  }
}

/** Sends to every device; returns how many accepted the message. */
export async function sendToDevices(
  db: Database,
  ctx: PushContext,
  subs: readonly PushSubscriptionRow[],
  payload: PushPayload,
): Promise<number> {
  const outcomes = await Promise.all(subs.map((s) => sendOne(ctx, s, payload)));
  const now = Date.now();
  const writes = subs.map((s, i) => {
    const where = and(eq(pushSubscriptions.id, s.id), eq(pushSubscriptions.userId, s.userId));
    switch (outcomes[i]) {
      case "sent":
        return db
          .update(pushSubscriptions)
          .set({ lastSuccessAt: now, failureCount: 0 })
          .where(where);
      case "gone":
        return db.delete(pushSubscriptions).where(where);
      default:
        return s.failureCount + 1 >= MAX_PUSH_FAILURES
          ? db.delete(pushSubscriptions).where(where)
          : db
              .update(pushSubscriptions)
              .set({ failureCount: sql`${pushSubscriptions.failureCount} + 1` })
              .where(where);
    }
  });
  const [first, ...rest] = writes;
  if (first) await db.batch([first, ...rest]);
  return outcomes.filter((o) => o === "sent").length;
}

export function userSubscriptions(db: Database, userId: string) {
  return db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)).all();
}
