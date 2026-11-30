/**
 * Sending Web Push messages to a user's devices, and keeping the device
 * list healthy (RFC 8030 §5, §6):
 * - 404/410: the subscription is gone; removed at once.
 * - 413: our payload is too big. That's our bug, not the device's: logged,
 *   and not counted against the device.
 * - 429 and 5xx: the push service is busy or down. Not counted either; a
 *   Retry-After skips that device until then (capped at a day).
 * - Other 4xx and network errors: counted; removed after MAX_PUSH_FAILURES
 *   in a row.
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

/** The longest Retry-After we honour. */
export const MAX_PUSH_BACKOFF_MS = 24 * 60 * 60_000;

export type PushOutcome =
  | { kind: "sent" }
  | { kind: "gone" }
  /** The push service is throttling or down: not the device's fault. */
  | { kind: "busy"; retryAfterMs: number | null }
  /** We sent something the service won't take (413): our bug. */
  | { kind: "rejected_payload" }
  | { kind: "failed" };

/** Retry-After as delay-seconds or an HTTP date, in ms from `now` (null if absent/invalid). */
export function parseRetryAfter(value: string | null, now: number): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  let ms: number;
  if (/^\d+$/.test(trimmed)) ms = Number(trimmed) * 1000;
  else {
    const at = Date.parse(trimmed);
    if (Number.isNaN(at)) return null;
    ms = at - now;
  }
  if (ms <= 0) return null;
  return Math.min(ms, MAX_PUSH_BACKOFF_MS);
}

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
    if (res.ok) return { kind: "sent" };
    if (res.status === 404 || res.status === 410) return { kind: "gone" };
    if (res.status === 413) {
      console.error("Push payload rejected as too large", { tag: payload.tag });
      return { kind: "rejected_payload" };
    }
    if (res.status === 429 || res.status >= 500) {
      return {
        kind: "busy",
        retryAfterMs: parseRetryAfter(res.headers.get("Retry-After"), Date.now()),
      };
    }
    return { kind: "failed" };
  } catch (error) {
    console.error("Push send failed", describeError(error));
    return { kind: "failed" };
  }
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
  const ready = subs.filter((s) => s.backoffUntil === null || s.backoffUntil <= now);
  const outcomes = await Promise.all(ready.map((s) => sendOne(ctx, s, payload)));
  const writes = ready.flatMap((s, i) => {
    const where = and(eq(pushSubscriptions.id, s.id), eq(pushSubscriptions.userId, s.userId));
    const outcome = outcomes[i] ?? { kind: "failed" };
    switch (outcome.kind) {
      case "sent":
        return [
          db
            .update(pushSubscriptions)
            .set({ lastSuccessAt: now, failureCount: 0, backoffUntil: null })
            .where(where),
        ];
      case "gone":
        return [db.delete(pushSubscriptions).where(where)];
      case "rejected_payload":
        return [];
      case "busy":
        return outcome.retryAfterMs === null
          ? []
          : [
              db
                .update(pushSubscriptions)
                .set({ backoffUntil: now + outcome.retryAfterMs })
                .where(where),
            ];
      default:
        // "failed": an error that is the device's (other 4xx, network).
        return [
          s.failureCount + 1 >= MAX_PUSH_FAILURES
            ? db.delete(pushSubscriptions).where(where)
            : db
                .update(pushSubscriptions)
                .set({ failureCount: sql`${pushSubscriptions.failureCount} + 1` })
                .where(where),
        ];
    }
  });
  const [first, ...rest] = writes;
  if (first) await db.batch([first, ...rest]);
  return outcomes.filter((o) => o.kind === "sent").length;
}

export function userSubscriptions(db: Database, userId: string) {
  return db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)).all();
}
